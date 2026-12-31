@echo off
setlocal
set OPENAI_BASE_URL=https://api.chatanywhere.org/v1
rem Credential comes from the environment (or the gitignored root .env) —
rem never hardcode keys here: this file is tracked, and history is forever.
if not defined OPENAI_API_KEY if exist "%~dp0..\.env" (
  for /f "usebackq tokens=1,* delims==" %%A in (`findstr /b /c:"OPENAI_API_KEY=" "%~dp0..\.env"`) do set "OPENAI_API_KEY=%%B"
)
if not defined OPENAI_API_KEY (
  echo [opencode-mesh] OPENAI_API_KEY is not set.
  echo   Set it once:  python bin\camelot_keys.py set openai
  echo   or export OPENAI_API_KEY in your shell / add it to the root .env.
  exit /b 1
)
npx opencode %*
