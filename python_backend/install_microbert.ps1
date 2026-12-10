$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$externalDir = Join-Path $repoRoot 'external\microbert'
$modelParent = Join-Path $repoRoot 'models\microbert'
New-Item -ItemType Directory -Force -Path (Split-Path $externalDir) | Out-Null
New-Item -ItemType Directory -Force -Path $modelParent | Out-Null
if (-not (Test-Path (Join-Path $externalDir '.git'))) {
  git clone https://github.com/jhuapl-bio/microbert.git $externalDir
}
git -C $externalDir checkout 7815b42317c9af5123eeaddca10508d81e3418da
$download = @'
from huggingface_hub import snapshot_download
snapshot_download(
    repo_id="jhuapl-bio/microbert",
    revision="2347f2e337f9db69f0b76989eb80a40c3dfa1f5d",
    allow_patterns=["taxonomy/DNABERT-2-117M-taxonomy/**"],
    local_dir="models/microbert",
)
'@
Push-Location $repoRoot
try { $download | python - } finally { Pop-Location }
