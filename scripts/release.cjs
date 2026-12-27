const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const DEFAULT_OWNER = 'thanhphat2006bl-spec';
const DEFAULT_REPO = 'nexus-utility';

function printUsage() {
  console.log(`Usage: node scripts/release.cjs [options]

Options:
  --dry-run             Run checks/tests and print the release plan without building or publishing
  --build-only          Run checks/tests and build the NSIS installer locally without publishing
  --draft               Publish the GitHub release as a draft
  --notes <text>        Custom release notes body
  --notes-file <path>   Read release notes body from a UTF-8 file
  -h, --help            Show this help message
`);
}

function parseArgs(argv) {
  const opts = {
    dryRun: false,
    buildOnly: false,
    draft: false,
    notes: '',
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--build-only') {
      opts.buildOnly = true;
    } else if (arg === '--draft') {
      opts.draft = true;
    } else if (arg === '--notes') {
      if (i + 1 >= argv.length) throw new Error('--notes requires a value');
      opts.notes = argv[++i];
    } else if (arg.startsWith('--notes=')) {
      opts.notes = arg.slice('--notes='.length);
    } else if (arg === '--notes-file') {
      if (i + 1 >= argv.length) throw new Error('--notes-file requires a file path');
      opts.notes = fs.readFileSync(path.resolve(process.cwd(), argv[++i]), 'utf8');
    } else if (arg.startsWith('--notes-file=')) {
      opts.notes = fs.readFileSync(path.resolve(process.cwd(), arg.slice('--notes-file='.length)), 'utf8');
    } else if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  return opts;
}

function readConfig() {
  const pkgPath = path.join(root, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const version = String(pkg.version || '').trim();
  if (!version) throw new Error('package.json is missing "version"');

  const productName = String(pkg.productName || (pkg.build && pkg.build.productName) || pkg.name || 'Nexus Utility').trim();
  const build = pkg.build || {};
  const publishList = Array.isArray(build.publish) ? build.publish : build.publish ? [build.publish] : [];
  const ghPub = publishList.find(entry => entry && entry.provider === 'github') || {};
  const owner = String(ghPub.owner || DEFAULT_OWNER).trim();
  const repo = String(ghPub.repo || DEFAULT_REPO).trim();

  const outRel = (build.directories && build.directories.output) || '../../output EXE';
  const outputDir = path.resolve(root, outRel);

  const rawArtifact = (build.win && build.win.artifactName) || `${productName} Setup \${version}.exe`;
  const exeName = rawArtifact
    .replace(/\$\{version\}/g, version)
    .replace(/\$\{productName\}/g, productName);

  return {
    version,
    tag: `v${version}`,
    productName,
    owner,
    repo,
    outputDir,
    exeName,
    blockmapName: `${exeName}.blockmap`,
    latestYmlName: 'latest.yml',
  };
}

function detectAuth() {
  const envToken = (process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '').trim();
  if (envToken) {
    return { method: 'token', token: envToken };
  }

  const ghCheck = spawnSync('gh', ['auth', 'status'], {
    stdio: 'ignore',
    windowsHide: true,
  });
  if (!ghCheck.error && ghCheck.status === 0) {
    return { method: 'gh', token: null };
  }

  return { method: 'none', token: null };
}

function printMissingAuthHelp(cfg) {
  console.error('Error: Cannot publish release because no GitHub authentication was found.');
  console.error('');
  console.error('To publish, choose one of the following:');
  console.error('  1. Set GH_TOKEN (or GITHUB_TOKEN) with repo release write permissions:');
  console.error('       PowerShell: $env:GH_TOKEN = "<your-personal-access-token>"');
  console.error('       npm run release');
  console.error('  2. Or install and sign in with GitHub CLI (gh):');
  console.error('       gh auth login');
  console.error('       npm run release');
  console.error('  3. Or build the installer locally without publishing:');
  console.error('       node scripts/release.cjs --build-only');
  console.error(`  4. Or push tag ${cfg.tag} to GitHub to trigger .github/workflows/release.yml.`);
}

function runNode(args, extraEnv) {
  const result = spawnSync(process.execPath, args, {
    cwd: root,
    stdio: 'inherit',
    windowsHide: true,
    env: extraEnv ? { ...process.env, ...extraEnv } : process.env,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Command failed with exit code ${result.status}`);
  }
}

function runChecksAndTests() {
  console.log('[release] Running syntax and dependency checks...');
  runNode([path.join(root, 'scripts', 'check.cjs')]);

  console.log('[release] Running test suite...');
  const testsDir = path.join(root, 'tests');
  const testFiles = fs.readdirSync(testsDir)
    .filter(name => name.endsWith('.test.cjs'))
    .sort()
    .map(name => path.join(testsDir, name));
  runNode(['--test', ...testFiles]);
}

function getElectronBuilderCli() {
  const cliPath = path.join(root, 'node_modules', 'electron-builder', 'cli.js');
  if (!fs.existsSync(cliPath)) {
    throw new Error('electron-builder is not installed. Run "npm ci" or "npm install" first.');
  }
  return cliPath;
}

function verifyArtifacts(cfg) {
  const paths = {
    exe: path.join(cfg.outputDir, cfg.exeName),
    blockmap: path.join(cfg.outputDir, cfg.blockmapName),
    latestYml: path.join(cfg.outputDir, cfg.latestYmlName),
  };

  for (const [label, filePath] of Object.entries(paths)) {
    if (!fs.existsSync(filePath)) {
      throw new Error(`Expected release artifact missing (${label}): ${filePath}`);
    }
  }
  return paths;
}

function parseRemoteArtifactName(latestYmlPath, fallbackExeName) {
  const content = fs.readFileSync(latestYmlPath, 'utf8');
  const match = content.match(/^\s*path:\s*['"]?(.+?)['"]?\s*$/m);
  return match ? match[1].trim() : fallbackExeName.replace(/\s+/g, '-');
}

async function githubApi(token, apiPath, options = {}) {
  const url = `https://api.github.com${apiPath}`;
  const res = await fetch(url, {
    method: options.method || 'GET',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'User-Agent': `${cfgUserAgent()}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`GitHub API ${options.method || 'GET'} ${apiPath} failed (${res.status}): ${text.slice(0, 300)}`);
  }
  return res.status === 204 ? null : res.json();
}

function cfgUserAgent() {
  return 'nexus-utility-release-script';
}

async function updateReleaseNotesWithToken(cfg, token, notes, draft) {
  const releases = await githubApi(token, `/repos/${cfg.owner}/${cfg.repo}/releases?per_page=30`);
  const target = releases.find(r => r.tag_name === cfg.tag || r.tag_name === cfg.version);
  if (!target) {
    throw new Error(`Published release for tag ${cfg.tag} was not found on ${cfg.owner}/${cfg.repo}.`);
  }

  const patch = {
    name: `${cfg.productName} ${cfg.tag}`,
    body: notes,
  };
  if (draft) {
    patch.draft = true;
  }

  await githubApi(token, `/repos/${cfg.owner}/${cfg.repo}/releases/${target.id}`, {
    method: 'PATCH',
    body: patch,
  });
}

function publishWithGhCli(cfg, artifacts, opts) {
  const repoSlug = `${cfg.owner}/${cfg.repo}`;
  const remoteExeName = parseRemoteArtifactName(artifacts.latestYml, cfg.exeName);
  const remoteBlockmapName = `${remoteExeName}.blockmap`;
  const notes = opts.notes || `${cfg.productName} ${cfg.tag}`;

  const view = spawnSync('gh', ['release', 'view', cfg.tag, '--repo', repoSlug], {
    stdio: 'ignore',
    windowsHide: true,
  });

  if (view.error) throw view.error;

  if (view.status === 0) {
    const editArgs = ['release', 'edit', cfg.tag, '--repo', repoSlug, '--title', `${cfg.productName} ${cfg.tag}`];
    if (opts.notes) editArgs.push('--notes', notes);
    if (opts.draft) editArgs.push('--draft');
    const editRes = spawnSync('gh', editArgs, { stdio: 'inherit', windowsHide: true });
    if (editRes.error || editRes.status !== 0) {
      throw editRes.error || new Error(`gh release edit failed with status ${editRes.status}`);
    }
  } else {
    const createArgs = [
      'release', 'create', cfg.tag,
      '--repo', repoSlug,
      '--title', `${cfg.productName} ${cfg.tag}`,
      '--notes', notes,
    ];
    if (opts.draft) createArgs.push('--draft');
    const createRes = spawnSync('gh', createArgs, { stdio: 'inherit', windowsHide: true });
    if (createRes.error || createRes.status !== 0) {
      throw createRes.error || new Error(`gh release create failed with status ${createRes.status}`);
    }
  }

  const uploadArgs = [
    'release', 'upload', cfg.tag,
    '--repo', repoSlug,
    '--clobber',
    `${artifacts.exe}#${remoteExeName}`,
    `${artifacts.blockmap}#${remoteBlockmapName}`,
    `${artifacts.latestYml}#${cfg.latestYmlName}`,
  ];
  const uploadRes = spawnSync('gh', uploadArgs, { stdio: 'inherit', windowsHide: true });
  if (uploadRes.error || uploadRes.status !== 0) {
    throw uploadRes.error || new Error(`gh release upload failed with status ${uploadRes.status}`);
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printUsage();
    return;
  }

  const cfg = readConfig();
  const auth = detectAuth();

  if (!opts.dryRun && !opts.buildOnly && auth.method === 'none') {
    printMissingAuthHelp(cfg);
    process.exitCode = 1;
    return;
  }

  runChecksAndTests();

  if (opts.dryRun) {
    const authLabel = auth.method === 'token'
      ? 'GH_TOKEN/GITHUB_TOKEN (present, redacted)'
      : auth.method === 'gh'
        ? 'gh CLI (authenticated)'
        : 'not configured';
    console.log('');
    console.log('[release:dry-run] Release plan:');
    console.log(`  Repository:   ${cfg.owner}/${cfg.repo}`);
    console.log(`  Tag:          ${cfg.tag} (version ${cfg.version})`);
    console.log(`  Output dir:   ${cfg.outputDir}`);
    console.log(`  Artifacts:    ${cfg.exeName}, ${cfg.blockmapName}, ${cfg.latestYmlName}`);
    console.log(`  Mode:         ${opts.buildOnly ? 'build-only' : opts.draft ? 'draft release' : 'published release'}`);
    console.log(`  Custom notes: ${opts.notes ? 'yes' : 'no (default)'}`);
    console.log(`  GitHub auth:  ${authLabel}`);
    console.log('[release:dry-run] Checks & tests passed. No installer built and nothing uploaded.');
    return;
  }

  const cliPath = getElectronBuilderCli();

  if (opts.buildOnly) {
    console.log('[release] Building NSIS installer (--publish never)...');
    runNode([cliPath, '--win', 'nsis', '--publish', 'never']);
    const artifacts = verifyArtifacts(cfg);
    console.log('[release] Build complete:');
    for (const filePath of Object.values(artifacts)) {
      const sizeMiB = (fs.statSync(filePath).size / 1048576).toFixed(2);
      console.log(`  - ${filePath} (${sizeMiB} MiB)`);
    }
    return;
  }

  if (auth.method === 'token') {
    console.log(`[release] Building and publishing ${cfg.tag} to ${cfg.owner}/${cfg.repo} via electron-builder...`);
    const ebEnv = {
      GH_TOKEN: auth.token,
      EP_GH_IGNORE_TIME: 'true',
      ...(opts.draft ? { EP_DRAFT: 'true' } : {}),
    };
    runNode([cliPath, '--win', 'nsis', '--publish', 'always'], ebEnv);
    const artifacts = verifyArtifacts(cfg);

    if (opts.notes) {
      console.log('[release] Updating release notes via GitHub REST API...');
      await updateReleaseNotesWithToken(cfg, auth.token, opts.notes, opts.draft);
    }

    console.log(`[release] Published ${cfg.tag} to https://github.com/${cfg.owner}/${cfg.repo}/releases/tag/${cfg.tag}`);
    console.log(`[release] Local artifacts verified in ${cfg.outputDir}: ${path.basename(artifacts.exe)}, ${path.basename(artifacts.blockmap)}, ${path.basename(artifacts.latestYml)}`);
    return;
  }

  if (auth.method === 'gh') {
    console.log('[release] Building NSIS installer (--publish never)...');
    runNode([cliPath, '--win', 'nsis', '--publish', 'never']);
    const artifacts = verifyArtifacts(cfg);
    console.log(`[release] Publishing ${cfg.tag} to ${cfg.owner}/${cfg.repo} via gh CLI...`);
    publishWithGhCli(cfg, artifacts, opts);
    console.log(`[release] Published ${cfg.tag} to https://github.com/${cfg.owner}/${cfg.repo}/releases/tag/${cfg.tag}`);
  }
}

main().catch(error => {
  console.error(`[release] Failed: ${error.message}`);
  process.exitCode = 1;
});
