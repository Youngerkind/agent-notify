<#
.SYNOPSIS
  Build the VSIX and publish a GitHub Release for the current package.json version.

.DESCRIPTION
  Default is a dry run: it only checks (token, git state, tag, existing release)
  and prints what would happen. Add -Publish to actually build, upload and
  create the release.

  The GitHub token is read from $env:GITHUB_TOKEN (or $env:GH_TOKEN), falling
  back to the user-level environment variable (so it also works from VS Code
  terminals started before setx). The token needs the repo scope (or a
  fine-grained token with Contents: read and write).

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts/release.ps1
  powershell -ExecutionPolicy Bypass -File scripts/release.ps1 -Publish
#>
[CmdletBinding()]
param(
  [switch]$Publish,
  [switch]$Yes,
  [string]$Branch = 'main'
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Push-Location $root

function Write-Step([string]$Message) {
  Write-Host ""
  Write-Host "== $Message" -ForegroundColor Cyan
}

function Write-Info([string]$Message) {
  Write-Host "   $Message"
}

function Fail([string]$Message) {
  Write-Host ""
  Write-Host "ERROR: $Message" -ForegroundColor Red
  exit 1
}

function Get-Token {
  $token = $env:GITHUB_TOKEN
  if ([string]::IsNullOrWhiteSpace($token)) { $token = $env:GH_TOKEN }
  if ([string]::IsNullOrWhiteSpace($token)) {
    $token = [Environment]::GetEnvironmentVariable('GITHUB_TOKEN', 'User')
  }
  if ([string]::IsNullOrWhiteSpace($token)) {
    Fail "GITHUB_TOKEN 未设置。请先执行 setx GITHUB_TOKEN `"<token>`"，或在新终端里设置。"
  }
  return $token
}

function Read-TempFile([string]$Path) {
  $text = [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8)
  Remove-Item -LiteralPath $Path -Force
  return $text
}

try {
  $packageJsonPath = Join-Path $root 'package.json'
  $packageJson = [System.IO.File]::ReadAllText($packageJsonPath, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
  $version = $packageJson.version
  $tag = "v$version"
  $vsixName = "$($packageJson.name)-$version.vsix"
  $vsixPath = Join-Path $root $vsixName

  $repoUrl = [string]$packageJson.repository.url
  if ($repoUrl -notmatch 'github\.com[/:]([^/]+)/([^/]+?)(?:\.git)?$') {
    Fail "无法从 package.json repository.url 解析 GitHub 仓库：$repoUrl"
  }
  $owner = $Matches[1]
  $repo = $Matches[2]
  $apiBase = 'https://api.github.com'
  $uploadsBase = 'https://uploads.github.com'
  $releaseUrl = "https://github.com/$owner/$repo/releases/tag/$tag"
  $mode = if ($Publish) { 'PUBLISH' } else { 'DRY RUN' }

  Write-Step "版本与模式"
  Write-Info "package.json version : $version"
  Write-Info "release tag          : $tag"
  Write-Info "vsix                 : $vsixName"
  Write-Info "repository           : $owner/$repo"
  Write-Info "mode                 : $mode"

  $token = Get-Token

  Write-Step "Git 状态"
  $dirty = @(& git status --porcelain)
  if ($dirty.Count -gt 0) {
    Write-Info "WARNING: 工作区有未提交改动："
    $dirty | ForEach-Object { Write-Info "  $_" }
  } else {
    Write-Info "工作区干净"
  }

  $head = (& git rev-parse HEAD).Trim()
  $remoteLine = (& git ls-remote origin "refs/heads/$Branch" | Select-Object -First 1)
  $remoteHead = if ($remoteLine) { ($remoteLine -split '\s+')[0] } else { '' }
  Write-Info "HEAD                 : $head"
  Write-Info "origin/$Branch       : $remoteHead"
  if (-not $remoteHead -or $head -ne $remoteHead) {
    Write-Info "WARNING: 当前提交还没有推送到 origin/$Branch，发布前需要先 push"
  }

  Write-Step "GitHub 连通性"
  $userFile = [System.IO.Path]::GetTempFileName()
  $userCode = (& curl.exe -s -o $userFile -w '%{http_code}' -H "Authorization: Bearer $token" -H 'Accept: application/vnd.github+json' "$apiBase/user")
  $userText = Read-TempFile $userFile
  if ($userCode -ne '200') {
    Fail "token 认证失败（HTTP $userCode）：$userText"
  }
  $user = $userText | ConvertFrom-Json
  Write-Info "token 用户           : $($user.login) (id $($user.id))"

  $repoFile = [System.IO.Path]::GetTempFileName()
  $repoCode = (& curl.exe -s -o $repoFile -w '%{http_code}' -H "Authorization: Bearer $token" -H 'Accept: application/vnd.github+json' "$apiBase/repos/$owner/$repo")
  $repoText = Read-TempFile $repoFile
  if ($repoCode -eq '404') {
    Fail "仓库 $owner/$repo 不可见（404）。请检查仓库名和 token 权限。"
  }
  if ($repoCode -ne '200') {
    Fail "读取仓库失败（HTTP $repoCode）：$repoText"
  }
  $repoInfo = $repoText | ConvertFrom-Json
  Write-Info "仓库                 : $($repoInfo.full_name) (private: $($repoInfo.private))"

  Write-Step "发布前置检查"
  $remoteTagLine = (& git ls-remote --tags origin "refs/tags/$tag" | Select-Object -First 1)
  if ($remoteTagLine) {
    Write-Info "tag $tag 已存在于 origin"
  } else {
    Write-Info "tag $tag 尚不存在（发布时由 API 创建）"
  }

  $releaseFile = [System.IO.Path]::GetTempFileName()
  $releaseCode = (& curl.exe -s -o $releaseFile -w '%{http_code}' -H "Authorization: Bearer $token" -H 'Accept: application/vnd.github+json' "$apiBase/repos/$owner/$repo/releases/tags/$tag")
  $releaseBody = Read-TempFile $releaseFile
  if ($releaseCode -eq '200') {
    Write-Info "Release $tag 已存在"
    if ($Publish) { Fail "Release $tag 已存在，已中止以避免重复发布。" }
  } elseif ($releaseCode -eq '404') {
    Write-Info "Release $tag 尚不存在"
  } else {
    Write-Info "检查 Release 返回 HTTP $releaseCode：$releaseBody"
    if ($Publish) { Fail "无法确认 Release 状态，已中止。" }
  }

  if (-not $Publish) {
    Write-Step "DRY RUN 结束"
    Write-Info "未调用任何写接口。"
    Write-Info "确认无误后运行："
    Write-Info "  powershell -ExecutionPolicy Bypass -File scripts/release.ps1 -Publish"
    exit 0
  }

  # Hard requirements for an actual release.
  if ($dirty.Count -gt 0) { Fail "工作区不干净，发布前请先提交。" }
  if (-not $remoteHead -or $head -ne $remoteHead) { Fail "当前提交未推送到 origin/$Branch，请先 git push。" }

  if (-not $Yes) {
    $answer = Read-Host "将构建并发布 $tag 到 GitHub，继续？(y/N)"
    if ($answer -notmatch '^[Yy]') {
      Write-Info "已取消。"
      exit 0
    }
  }

  Write-Step "构建 VSIX"
  & npm run package
  if ($LASTEXITCODE -ne 0) { Fail "npm run package 失败。" }
  if (-not (Test-Path -LiteralPath $vsixPath)) { Fail "没有找到 $vsixName。" }
  Write-Info "已生成 $vsixPath"

  Write-Step "创建 Release"
  $commitSubject = (& git log -1 --pretty=%s).Trim()
  $payload = @{
    tag_name         = $tag
    target_commitish = $Branch
    name             = "Agent Notify $tag"
    body             = "Automated release for $tag.`n`nCommit: $($head.Substring(0, 7)) - $commitSubject"
    draft            = $false
    prerelease       = $false
  } | ConvertTo-Json -Depth 4

  $payloadFile = [System.IO.Path]::GetTempFileName()
  [System.IO.File]::WriteAllText($payloadFile, $payload, (New-Object System.Text.UTF8Encoding($false)))
  $releaseResponseFile = [System.IO.Path]::GetTempFileName()
  $releaseCreateCode = (& curl.exe -s -o $releaseResponseFile -w '%{http_code}' -X POST -H "Authorization: Bearer $token" -H 'Accept: application/vnd.github+json' -H 'Content-Type: application/json' --data-binary "@$payloadFile" "$apiBase/repos/$owner/$repo/releases")
  $releaseResponseBody = [System.IO.File]::ReadAllText($releaseResponseFile, [System.Text.Encoding]::UTF8)
  Remove-Item -LiteralPath $payloadFile, $releaseResponseFile -Force
  if ($releaseCreateCode -ne '201') {
    Fail "创建 Release 失败（HTTP $releaseCreateCode）：$releaseResponseBody"
  }
  $release = $releaseResponseBody | ConvertFrom-Json
  Write-Info "Release id           : $($release.id)"

  Write-Step "上传 VSIX"
  $uploadResponseFile = [System.IO.Path]::GetTempFileName()
  $uploadCode = (& curl.exe -s -o $uploadResponseFile -w '%{http_code}' -X POST -H "Authorization: Bearer $token" -H 'Accept: application/vnd.github+json' -H 'Content-Type: application/octet-stream' --data-binary "@$vsixPath" "$uploadsBase/repos/$owner/$repo/releases/$($release.id)/assets?name=$vsixName")
  $uploadBody = [System.IO.File]::ReadAllText($uploadResponseFile, [System.Text.Encoding]::UTF8)
  Remove-Item -LiteralPath $uploadResponseFile -Force
  if ($uploadCode -ne '201') {
    Fail "上传失败（HTTP $uploadCode）：$uploadBody"
  }
  $asset = $uploadBody | ConvertFrom-Json

  Write-Step "完成"
  Write-Info "Release: $releaseUrl"
  Write-Info "附件   : $($asset.browser_download_url)"

  # The release API creates the tag on the server; sync it locally (best effort).
  & cmd.exe /c "git fetch --tags origin >nul 2>&1" | Out-Null
}
finally {
  Pop-Location
}
