import { PACKAGE_NAME, PACKAGE_VERSION } from './constants.mjs';
import { runBrief } from './commands/brief.mjs';
import { runDemo } from './commands/demo.mjs';
import { runDoctor } from './commands/doctor.mjs';
import { runFit } from './commands/fit.mjs';

const HELP_TEXT = `${PACKAGE_NAME} v${PACKAGE_VERSION} (draft — zero dependencies, read-only public CLI)

Usage:
  skedswift doctor [--base-url <url>] [--json]
  skedswift fit --accounts <n> [--platforms <csv>] [--unsupported <csv>]
                [--tiktok inbox_draft|private_direct|public_direct|public_auto_post]
                [--youtube-per-day <n>] [--requires-self-hosting] [--requires-free-plan]
                [--base-url <url>] [--owner] [--json]
                (--owner prints one owner-facing next step and never opens a link)
                (--platforms accepts instagram,tiktok,youtube,linkedin,facebook)
                (--unsupported accepts 8 slugs: threads,bluesky,pinterest,x,reddit,substack,mastodon,other;
                 dated price comparisons cover 1-50 profiles)
  skedswift demo [--fixture short-too-long] [--base-url <url>] [--offline] [--json]
  skedswift brief --file <week.json> [--preview] [--json]

Dashboard access:
  Owners confirm individual Instagram photos, TikTok Inbox drafts and YouTube uploads.
  The CLI cannot approve or send them. See https://skedswift.com/docs#capability-status

Guardrails:
  - Defaults to https://skedswift.com. Rejects non-HTTPS except literal http://127.0.0.1 / http://localhost.
  - Zero credentials, zero writes, zero publishing, zero checkout links opened, zero telemetry.
  - \`brief --preview\` runs 100% locally and never transmits your plan.
`;

const VALUE_FLAGS = new Set([
  '--base-url',
  '--accounts',
  '--platforms',
  '--tiktok',
  '--youtube-per-day',
  '--unsupported',
  '--fixture',
  '--file',
]);

const BOOLEAN_FLAGS = new Set([
  '--json',
  '--offline',
  '--preview',
  '--requires-self-hosting',
  '--requires-free-plan',
  '--owner',
  '--help',
  '-h',
  '--version',
  '-v',
]);

function parseFlags(args) {
  const flags = {};
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (token.includes('=') && token.startsWith('--')) {
      const eqIdx = token.indexOf('=');
      const key = token.slice(0, eqIdx);
      const val = token.slice(eqIdx + 1);
      if (!VALUE_FLAGS.has(key)) throw new Error(`Unknown flag "${key}". Run \`skedswift --help\`.`);
      flags[key] = val;
      continue;
    }
    if (BOOLEAN_FLAGS.has(token)) {
      flags[token] = true;
      continue;
    }
    if (VALUE_FLAGS.has(token)) {
      const val = args[i + 1];
      if (val === undefined || val.startsWith('--')) {
        throw new Error(`Flag "${token}" requires a value.`);
      }
      flags[token] = val;
      i += 1;
      continue;
    }
    throw new Error(`Unknown argument "${token}". Run \`skedswift --help\`.`);
  }
  return flags;
}

/**
 * Execute CLI argv and return { exitCode, stdout, stderr }.
 * @param {string[]} argv
 */
export async function runCli(argv) {
  if (argv.length === 0 || argv[0] === '--help' || argv[0] === '-h') {
    return { exitCode: 0, stdout: HELP_TEXT, stderr: '' };
  }
  if (argv[0] === '--version' || argv[0] === '-v') {
    return { exitCode: 0, stdout: `${PACKAGE_VERSION}\n`, stderr: '' };
  }

  const command = argv[0];
  let flags;
  try {
    flags = parseFlags(argv.slice(1));
  } catch (err) {
    return { exitCode: 2, stdout: '', stderr: `Error: ${err instanceof Error ? err.message : String(err)}\n` };
  }

  if (flags['--help'] || flags['-h']) {
    return { exitCode: 0, stdout: HELP_TEXT, stderr: '' };
  }

  try {
    let result;
    if (flags['--owner'] && command !== 'fit') throw new Error('--owner applies only to fit.');
    if (command === 'doctor') {
      result = await runDoctor({
        baseUrl: flags['--base-url'],
        json: Boolean(flags['--json']),
      });
    } else if (command === 'fit') {
      result = await runFit({
        accounts: flags['--accounts'],
        platforms: flags['--platforms'],
        unsupported: flags['--unsupported'],
        tiktok: flags['--tiktok'],
        youtubePerDay: flags['--youtube-per-day'],
        requiresSelfHosting: Boolean(flags['--requires-self-hosting']),
        requiresFreePlan: Boolean(flags['--requires-free-plan']),
        owner: Boolean(flags['--owner']),
        baseUrl: flags['--base-url'],
        json: Boolean(flags['--json']),
      });
    } else if (command === 'demo') {
      result = await runDemo({
        fixture: flags['--fixture'] ?? 'short-too-long',
        baseUrl: flags['--base-url'],
        offline: Boolean(flags['--offline']),
        json: Boolean(flags['--json']),
      });
    } else if (command === 'brief') {
      result = await runBrief({
        file: flags['--file'],
        preview: Boolean(flags['--preview']),
        json: Boolean(flags['--json']),
      });
    } else {
      return { exitCode: 2, stdout: '', stderr: `Unknown command "${command}". Run \`skedswift --help\`.\n` };
    }
    return { exitCode: result.exitCode, stdout: `${result.text}\n`, stderr: '' };
  } catch (err) {
    return { exitCode: 1, stdout: '', stderr: `Error: ${err instanceof Error ? err.message : String(err)}\n` };
  }
}
