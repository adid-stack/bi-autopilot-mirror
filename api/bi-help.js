import { TEMPLATE_META } from '../bot/templates.js';

// ─── Help text builders ────────────────────────────────────────────────────────
const HEADER = [
  '*🤖 BI Agent — how to ask*',
  '',
  'Phrase your request with these 4 pieces:',
  '> 1. *Action verb* — "how many", "who completed", "list", "export"',
  '> 2. *Org* — `org 19516` (org_id)',
  '> 3. *Granularity* — per user / per playlist / per bite',
  '> 4. *Time range* — `May 2026` · `1/1/2026-20/5/2026` · `last 30 days`',
].join('\n');

const FOOTER = [
  '',
  '_Replies are always in English; report content stays in the source language (often Hebrew)._',
  '_Tag `@BI Agent` in #bi-sync for any request. Type `/bi-help R_UCE` to drill into one report._',
].join('\n');

function buildFullHelp() {
  const lines = Object.entries(TEMPLATE_META).map(([id, m]) => {
    const trackLabel = m.track === 'A' ? 'Track A (instant)' : 'Track D (custom)';
    return `• \`${id}\` — *${m.name}* — ${trackLabel}\n   > ${m.example || '(no example)'}`;
  });
  return [
    HEADER,
    '',
    '*Active reports:*',
    lines.join('\n'),
    '',
    '*Anything else?* Tag `@BI Agent` and describe what you need — custom SQL is supported (Track D, pending Adi\'s approval).',
    FOOTER,
  ].join('\n');
}

function buildTemplateHelp(templateId) {
  const meta = TEMPLATE_META[templateId];
  if (!meta) {
    return `❓ Unknown report: \`${templateId}\`.\nRun \`/bi-help\` to see all active reports.`;
  }
  const required = meta.required.length > 0 ? meta.required.map(p => `\`${p}\``).join(', ') : '_(none)_';
  return [
    `*${templateId} — ${meta.name}*`,
    `Track: ${meta.track === 'A' ? 'A (instant)' : 'D (custom)'}`,
    `Required params: ${required}`,
    '',
    '*Example phrasing:*',
    `> ${meta.example || '(no example available)'}`,
    '',
    `_Keywords:_ ${meta.keywords}`,
    '',
    '_Run `/bi-help` to see all reports._',
  ].join('\n');
}

// ─── Slash command handler ─────────────────────────────────────────────────────
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(200).json({ text: 'BI Help is running.' });
  }

  const text = ((req.body && req.body.text) || '').trim();
  const message = text ? buildTemplateHelp(text.toUpperCase()) : buildFullHelp();

  return res.status(200).json({
    response_type: 'ephemeral',
    text: message,
  });
}
