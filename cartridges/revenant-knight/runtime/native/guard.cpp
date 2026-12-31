// SPDX-License-Identifier: MIT
// Linux worker boundary. No shell, no target execution, no caller-chosen commands.
#include <openssl/evp.h>
#include <openssl/pem.h>
#include <openssl/crypto.h>
#include <sys/types.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <sys/resource.h>
#include <fcntl.h>
#include <unistd.h>
#include <signal.h>
#include <chrono>
#include <ctime>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <memory>
#include <regex>
#include <sstream>
#include <stdexcept>
#include <thread>
#include <vector>
#include <iomanip>
#include <cstdlib>
namespace fs = std::filesystem;
using Bytes = std::vector<unsigned char>;
using Clock = std::chrono::steady_clock;
static constexpr uintmax_t maxArtifact = 256ULL * 1024 * 1024;
struct Failure : std::runtime_error { using runtime_error::runtime_error; };
static std::string readSmall(const fs::path &p, size_t max) {
    if (!fs::is_regular_file(fs::symlink_status(p)) || fs::file_size(p) > max)
        throw Failure("invalid_input_file");
    std::ifstream in(p, std::ios::binary);
    if (!in) throw Failure("input_unavailable");
    return {std::istreambuf_iterator<char>(in), {}};
}
static bool matches(const std::string &s, const char *r) { return std::regex_match(s, std::regex(r)); }
static std::string digest(const fs::path &p) {
    int fd = open(p.c_str(), O_RDONLY | O_NOFOLLOW | O_CLOEXEC | O_NONBLOCK);
    if (fd < 0) throw Failure("artifact_unavailable");
    struct stat st{};
    if (fstat(fd,&st) || !S_ISREG(st.st_mode) || st.st_size <= 0 || uintmax_t(st.st_size) > maxArtifact) {
        close(fd); throw Failure("artifact_size_or_type");
    }
    std::unique_ptr<EVP_MD_CTX, decltype(&EVP_MD_CTX_free)> ctx(EVP_MD_CTX_new(), EVP_MD_CTX_free);
    if (!ctx || EVP_DigestInit_ex(ctx.get(), EVP_sha256(), nullptr)!=1) { close(fd); throw Failure("hash_failed"); }
    char buf[65536]; ssize_t n; uintmax_t total=0;
    while ((n=read(fd,buf,sizeof(buf)))>0) {
        total+=uintmax_t(n);
        if (total>maxArtifact || EVP_DigestUpdate(ctx.get(),buf,size_t(n))!=1) { close(fd); throw Failure("hash_failed"); }
    }
    close(fd);
    if (n<0 || total!=uintmax_t(st.st_size)) throw Failure("artifact_read_failed");
    unsigned char out[EVP_MAX_MD_SIZE]; unsigned int count=0;
    if (EVP_DigestFinal_ex(ctx.get(),out,&count)!=1 || count!=32) throw Failure("hash_failed");
    std::ostringstream s; for(unsigned i=0;i<count;i++) s<<std::hex<<std::setw(2)<<std::setfill('0')<<unsigned(out[i]);
    return s.str();
}
struct Lease { std::string tenant, job, scope, hash, verdict; long long expiry; };
static Lease authorize(const fs::path &job, const fs::path &pub) {
    const auto payload=readSmall(job/"lease.txt",1024), sig=readSmall(job/"lease.sig",64);
    if (sig.size()!=64) throw Failure("signature_invalid");
    FILE *f=fopen(pub.c_str(),"rb"); if(!f) throw Failure("verification_key_unavailable");
    std::unique_ptr<EVP_PKEY,decltype(&EVP_PKEY_free)> key(PEM_read_PUBKEY(f,nullptr,nullptr,nullptr),EVP_PKEY_free); fclose(f);
    std::unique_ptr<EVP_MD_CTX,decltype(&EVP_MD_CTX_free)> ctx(EVP_MD_CTX_new(),EVP_MD_CTX_free);
    if (!key || EVP_PKEY_id(key.get())!=EVP_PKEY_ED25519 || !ctx ||
        EVP_DigestVerifyInit(ctx.get(),nullptr,nullptr,nullptr,key.get())!=1 ||
        EVP_DigestVerify(ctx.get(),reinterpret_cast<const unsigned char*>(sig.data()),sig.size(),
            reinterpret_cast<const unsigned char*>(payload.data()),payload.size())!=1) throw Failure("signature_invalid");
    std::istringstream stream(payload); std::vector<std::string> v; std::string line;
    while(std::getline(stream,line)) v.push_back(line);
    if (v.size()!=7 || v[0]!="revenant-lease-v1" || payload.back()!='\n' ||
        !matches(v[1],"[a-z0-9][a-z0-9_-]{0,63}") || !matches(v[2],"[a-f0-9]{32}") ||
        !matches(v[3],"native|js-archive|video-metadata|video-breakdown") ||
        !matches(v[4],"[a-f0-9]{64}") || !matches(v[5],"[0-9]{1,10}") ||
        !matches(v[6],"[A-Za-z0-9_-]{1,80}")) throw Failure("lease_invalid");
    auto exp=std::stoll(v[5]); auto now=std::time(nullptr);
    if (exp<=now || exp>now+3600) throw Failure("lease_expired_or_excessive");
    if (job.filename()!=v[2] || job.parent_path().filename()!=v[1]) throw Failure("scope_mismatch");
    if (digest(job/"artifact")!=v[4]) throw Failure("digest_mismatch");
    return {v[1],v[2],v[3],v[4],v[6],exp};
}
static std::string tool(const char *name) {
    const char *raw=getenv(name);
    if (!raw || !*raw || !fs::path(raw).is_absolute() || !fs::is_regular_file(raw) || access(raw,X_OK))
        throw Failure("provider_unavailable");
    return raw;
}
static int run(const std::vector<std::string> &args,const fs::path &job,int seconds) {
    // This child is never allowed to execute artifact bytes. Docker enforces no-network,
    // total memory and PID limits. Process group deadline guards descendants.
    int out=open((job/"provider.stdout").c_str(),O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW,0600);
    int err=open((job/"provider.stderr").c_str(),O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW,0600);
    if(out<0 || err<0){ if(out>=0)close(out); if(err>=0)close(err); throw Failure("output_exists_or_unavailable"); }
    std::vector<char*> argv; for(auto &s:args) argv.push_back(const_cast<char*>(s.c_str())); argv.push_back(nullptr);
    std::vector<std::pair<std::string,std::string>> env;
    for(auto key:{"PATH","GHIDRA_INSTALL_DIR","JAVA_HOME","REA_VIDEO_MODELS","REA_OCR_REC_MODEL"}) {
        if (const char* value=getenv(key)) env.emplace_back(key,value);
    }
    auto privateHome=(job/"home").string();
    fs::create_directory(privateHome); fs::permissions(privateHome,fs::perms::owner_all);
    pid_t pid=fork();
    if(pid<0){close(out);close(err);throw Failure("provider_spawn_failed");}
    if(pid==0){
        setpgid(0,0); if(chdir(job.c_str())!=0) _exit(126);
        int in=open("/dev/null",O_RDONLY); if(in<0 || dup2(in,0)<0 || dup2(out,1)<0 || dup2(err,2)<0) _exit(126);
        close(in);close(out);close(err);
        struct rlimit lim{64ULL*1024*1024,64ULL*1024*1024}; if(setrlimit(RLIMIT_FSIZE,&lim)) _exit(126);
        clearenv(); for(auto &e:env) setenv(e.first.c_str(),e.second.c_str(),1);
        setenv("HOME",privateHome.c_str(),1); setenv("TMPDIR",privateHome.c_str(),1);
        setenv("LANG","C.UTF-8",1);setenv("REA_VIDEO_THREADS","2",1);
        setenv("REA_GHIDRA_STARTUP_TIMEOUT_MS","600000",1);
        execv(argv[0],argv.data()); _exit(127);
    }
    close(out);close(err); setpgid(pid,pid);
    auto deadline=Clock::now()+std::chrono::seconds(seconds);
    int status=0;
    for(;;){
        auto waited=waitpid(pid,&status,WNOHANG);
        if(waited==pid){kill(-pid,SIGKILL); return WIFEXITED(status)?WEXITSTATUS(status):128+WTERMSIG(status);}
        if(waited<0 && errno!=EINTR){kill(-pid,SIGKILL);throw Failure("provider_wait_failed");}
        if(Clock::now()>=deadline){kill(-pid,SIGKILL);while(waitpid(pid,&status,0)<0 && errno==EINTR){};throw Failure("provider_timeout");}
        std::this_thread::sleep_for(std::chrono::milliseconds(100));
    }
}
int main(int argc,char**argv){
    try {
        if(argc!=3) throw Failure("usage_guard_job_public_key");
        fs::path job=fs::canonical(argv[1]);
        auto lease=authorize(job,argv[2]);
        std::vector<std::string> args;
        auto artifact=(job/"artifact").string();
        if(lease.scope=="native") args={tool("REVENANT_REA_BIN"),"analyze",artifact,"--provider","ghidra","--json"};
        else if(lease.scope=="js-archive") {
            // The fixed extension helps REA distinguish ASAR; never execute it.
            auto alias=job/"artifact.asar"; fs::create_hard_link(job/"artifact",alias);
            args={tool("REVENANT_REA_BIN"),"analyze-javascript-application",alias.string(),"--detail","complete","--json"};
        } else if(lease.scope=="video-metadata") args={tool("REVENANT_FFPROBE_BIN"),"-v","error","-protocol_whitelist","file,pipe","-show_format","-show_streams","-of","json",artifact};
        else {
            auto alias=job/"artifact.mp4"; fs::create_hard_link(job/"artifact",alias);
            args={tool("REVENANT_VIDEO_BIN"),"decompose",alias.string(),"-o",(job/"video").string(),"--lang","en","--no-ocr","--no-asr","--no-packaging"};
        }
        const auto remaining=lease.expiry-std::time(nullptr);
        if(remaining<=0) throw Failure("lease_expired");
        int exitCode=run(args,job,int(std::min<long long>(remaining,900)));
        if(exitCode!=0) throw Failure("provider_nonzero_exit");
        if(digest(job/"artifact")!=lease.hash) throw Failure("artifact_modified");
        // Exit 0 means provider ran, NOT that evidence is confirmed. Collector validates the output.
        std::cout<<"provider_exited_successfully\n";
        return 0;
    } catch(const Failure &e){std::cerr<<e.what()<<"\n";return 2;}
      catch(const std::exception&){std::cerr<<"worker_internal_error\n";return 3;}
}
