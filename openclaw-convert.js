#!/usr/bin/env node
/**
 * OpenClaw → Audit Studio Converter
 * Converts OpenClaw .jsonl session files to Audit Studio format
 * 
 * Usage:
 *   node openclaw-convert.js <session.jsonl> [output.json]
 * 
 * Example:
 *   node openclaw-convert.js ~/.openclaw/agents/main/sessions/abc123.jsonl audit-data.json
 * 
 * Or convert all sessions at once:
 *   node openclaw-convert.js --all
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

// ── HEARTBEAT / SYSTEM MESSAGE FILTER ─────────────────────────────────────────
// These are noise — skip them
const SKIP_PATTERNS = [
  /Read HEARTBEAT\.md/i,
  /HEARTBEAT_OK/i,
  /Current time:.*America\//i,
  /Follow it strictly\. Do not infer/i,
];

function isSkippable(text) {
  return SKIP_PATTERNS.some(p => p.test(text));
}

function extractText(content) {
  if (!content || !Array.isArray(content)) return '';
  return content
    .filter(c => c.type === 'text' && c.text)
    .map(c => c.text.trim())
    .join('\n')
    .trim();
}

// ── CONVERT ONE JSONL FILE ─────────────────────────────────────────────────────
function convertFile(inputPath) {
  if (!fs.existsSync(inputPath)) {
    console.error(`File not found: ${inputPath}`);
    process.exit(1);
  }

  const lines = fs.readFileSync(inputPath, 'utf8')
    .split('\n')
    .filter(l => l.trim())
    .map(l => {
      try { return JSON.parse(l); } catch { return null; }
    })
    .filter(Boolean);

  // Extract only message lines
  const messages = lines.filter(l => l.type === 'message' && l.message);

  // Pair user + assistant messages sequentially
  const interactions = [];
  let pendingUser = null;

  for (const line of messages) {
    const msg = line.message;
    const role = msg.role;
    const text = extractText(msg.content);
    const hasError = !!msg.errorMessage;

    if (role === 'user') {
      // Skip heartbeat/system pings
      if (isSkippable(text)) continue;
      if (!text) continue;
      pendingUser = text;

    } else if (role === 'assistant') {
      if (!pendingUser) continue;  // no user message to pair with
      if (hasError) { pendingUser = null; continue; }  // skip errored responses
      if (!text) { pendingUser = null; continue; }  // skip empty responses

      interactions.push({
        user: pendingUser,
        ai: text
      });
      pendingUser = null;
    }
  }

  return interactions;
}

// ── MAIN ───────────────────────────────────────────────────────────────────────
const args = process.argv.slice(2);

if (args.length === 0 || args[0] === '--help') {
  console.log(`
OpenClaw → Audit Studio Converter

Usage:
  node openclaw-convert.js <session.jsonl> [output.json]
  node openclaw-convert.js --all

Examples:
  node openclaw-convert.js session.jsonl
  node openclaw-convert.js session.jsonl my-audit.json
  node openclaw-convert.js --all
`);
  process.exit(0);
}

if (args[0] === '--all') {
  // Convert all sessions in ~/.openclaw/agents/main/sessions/
  const sessionsDir = path.join(os.homedir(), '.openclaw', 'agents', 'main', 'sessions');
  
  if (!fs.existsSync(sessionsDir)) {
    console.error(`Sessions directory not found: ${sessionsDir}`);
    process.exit(1);
  }

  const files = fs.readdirSync(sessionsDir).filter(f => f.endsWith('.jsonl'));
  
  if (!files.length) {
    console.log('No .jsonl session files found.');
    process.exit(0);
  }

  console.log(`Found ${files.length} session file(s). Converting...`);

  let allInteractions = [];
  for (const file of files) {
    const filePath = path.join(sessionsDir, file);
    const interactions = convertFile(filePath);
    console.log(`  ${file}: ${interactions.length} conversations`);
    allInteractions = allInteractions.concat(interactions);
  }

  const output = { interactions: allInteractions };
  const outFile = 'openclaw-all-sessions.json';
  fs.writeFileSync(outFile, JSON.stringify(output, null, 2));
  console.log(`\n✓ Exported ${allInteractions.length} total conversations → ${outFile}`);
  console.log(`  Upload ${outFile} to the Audit Studio`);

} else {
  // Convert single file
  const inputPath = args[0];
  const outputPath = args[1] || inputPath.replace('.jsonl', '-audit.json').split('/').pop();

  const interactions = convertFile(inputPath);

  if (!interactions.length) {
    console.log('⚠️  No scorable conversations found in this session.');
    console.log('   This session may be all heartbeat pings or errored responses.');
    console.log('   Try running: node openclaw-convert.js --all');
    process.exit(0);
  }

  const output = { interactions };
  fs.writeFileSync(outputPath, JSON.stringify(output, null, 2));

  console.log(`✓ Converted ${interactions.length} conversations → ${outputPath}`);
  console.log(`  Upload ${outputPath} to the Audit Studio`);
}
