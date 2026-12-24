import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const { chromium } = createRequire(resolve('package.json'))('playwright')
const urls = process.argv.slice(2).map(value => new URL(value))
if (!urls.length || urls.some(u => !['127.0.0.1','localhost','[::1]'].includes(u.hostname)
    || !['http:','https:'].includes(u.protocol) || u.username || u.password || u.search || u.hash)) {
  throw Error('Supply only local page URLs without credentials, query strings or fragments')
}
const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined})
const reports = []
try {
  for (const url of urls) {
    const context = await browser.newContext({serviceWorkers:'block'})
    await context.route('**/*',route=>{
      const req=route.request()
      if (new URL(req.url()).origin !== url.origin || !['GET','HEAD'].includes(req.method())) return route.abort()
      return route.continue()
    })
    const page = await context.newPage()
    let errors = 0
    page.on('pageerror',()=>errors++)
    for (const width of [320,390,768,1440]) {
      await page.setViewportSize({width,height:900})
      await page.emulateMedia({colorScheme:width===390?'light':'dark',reducedMotion:width===320?'reduce':'no-preference'})
      const response = await page.goto(url.href,{waitUntil:'domcontentloaded',timeout:20000})
      await page.evaluate(()=>document.fonts.ready)
      const metrics=await page.evaluate(()=>{
        const controls=[...document.querySelectorAll('button,nav a,[role=button]')]
          .map(el=>el.getBoundingClientRect()).filter(r=>r.width && r.height)
        return {overflow:document.documentElement.scrollWidth-innerWidth,heading:!!document.querySelector('h1'),
          lang:!!document.documentElement.lang,controls:controls.length,
          reviewTargets:controls.filter(r=>r.width<44 || r.height<44).length}
      })
      const status=response?.status()
      const pass=!!response?.ok() && !errors && metrics.overflow<=1 && metrics.heading && metrics.lang
      reports.push({path:url.pathname,width,status,errors,...metrics,pass})
      if(!pass) process.exitCode=1
    }
    await context.close()
  }
} finally { await browser.close() }
console.log(JSON.stringify(reports,null,2))
