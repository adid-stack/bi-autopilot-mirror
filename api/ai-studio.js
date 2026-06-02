import { waitUntil } from '@vercel/functions';
import { runBigQuery } from '../bot/tools.js';

const VIEW_SQL = `SELECT * FROM \`bites-new-api-ga4-report.bites_mongo.vw_aistudio_org_dashboard\` ORDER BY bites_created DESC`;

// ─── Format helpers ────────────────────────────────────────────────────────────
function fmtCost(n) {
  return '$' + Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: 0, maximumFractionDigits: 0,
  });
}

function convEmoji(pct) {
  if (pct >= 70) return '🟢';
  if (pct >= 30) return '🟡';
  return '🔴';
}

function fmtRow(r, i) {
  const conv = parseFloat(r.conversion_pct) || 0;
  return `${i + 1}. *${r.org_name}* — ${r.bites_created} bites, ${r.projects} proj, ${convEmoji(conv)} ${conv}% conv, ${fmtCost(r.total_ai_studio_cost)} (${fmtCost(r.cost_per_bite)}/bite)`;
}

// ─── Build Slack message ───────────────────────────────────────────────────────
function buildMessage(rows, filter) {
  const data = filter === 'atd' ? rows.filter(r => r.is_atd_lead === 'true') : rows;

  const totalOrgs = data.length;
  const totalCost = data.reduce((s, r) => s + (parseFloat(r.total_ai_studio_cost) || 0), 0);
  const totalBites = data.reduce((s, r) => s + (parseInt(r.bites_created) || 0), 0);
  const totalProjects = data.reduce((s, r) => s + (parseInt(r.projects) || 0), 0);
  const avgCPB = totalBites > 0 ? totalCost / totalBites : 0;
  const convPct = totalProjects > 0 ? (totalBites / totalProjects) * 100 : 0;

  const title = filter === 'atd' ? '🎯 AI Studio — ATD 2026 Leads' : '📊 AI Studio — All Orgs';
  const date = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

  const header = [
    `*${title}*  ·  ${date}`,
    '',
    `> *${totalOrgs}* orgs  ·  *${fmtCost(totalCost)}* total cost  ·  *${fmtCost(avgCPB)}*/bite  ·  *${convPct.toFixed(0)}%* conversion`,
    `> *${totalProjects}* projects → *${totalBites}* bites`,
  ].join('\n');

  const sorted = [...data].sort((a, b) => (parseInt(b.bites_created) || 0) - (parseInt(a.bites_created) || 0));
  const limit = filter === 'all' ? 999 : 15;
  const topSection = sorted.slice(0, limit).map((r, i) => fmtRow(r, i)).join('\n');

  let atdSection = '';
  if (filter !== 'atd') {
    const atdRows = rows
      .filter(r => r.is_atd_lead === 'true' && parseInt(r.bites_created) > 0)
      .sort((a, b) => (parseInt(b.bites_created) || 0) - (parseInt(a.bites_created) || 0));
    atdSection = atdRows.length > 0
      ? '\n\n*🎯 ATD 2026 Leads with Activity:*\n' + atdRows.map((r, i) => fmtRow(r, i)).join('\n')
      : '\n\n*🎯 ATD 2026 Leads:* No AI Studio activity yet.';
  }

  const pipe = data.reduce((acc, r) => {
    acc.text += parseFloat(r.text_script_cost) || 0;
    acc.tts += parseFloat(r.audio_tts_cost) || 0;
    acc.video += parseFloat(r.video_ai_cost) || 0;
    acc.image += parseFloat(r.image_ai_cost) || 0;
    return acc;
  }, { text: 0, tts: 0, video: 0, image: 0 });

  const pipeline = [
    '', '*Pipeline Cost Split:*',
    `> Text/Script: ${fmtCost(pipe.text)}  ·  Audio/TTS: ${fmtCost(pipe.tts)}  ·  Video: ${fmtCost(pipe.video)}  ·  Image: ${fmtCost(pipe.image)}`,
  ].join('\n');

  return header + '\n\n' + topSection + atdSection + pipeline;
}

// ─── Background work (runs after Slack gets the 200) ───────────────────────────
async function handleReport(responseUrl, filter) {
  try {
    const rows = await runBigQuery(VIEW_SQL);
    const message = buildMessage(rows, filter);

    await fetch(responseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ response_type: 'in_channel', text: message }),
    });
  } catch (err) {
    console.error('AI Studio bot error:', err);
    await fetch(responseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ response_type: 'ephemeral', text: `❌ Failed: ${err.message}` }),
    });
  }
}

// ─── Slash command handler ─────────────────────────────────────────────────────
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(200).json({ text: 'AI Studio bot is running.' });
  }

  const { text, response_url } = req.body;
  const filter = (text || '').trim().toLowerCase() || 'top10';

  // Keep function alive after responding (same pattern as slack-events.js)
  waitUntil(handleReport(response_url, filter));

  // Acknowledge immediately — Slack sees this within 3 seconds
  return res.status(200).json({
    response_type: 'ephemeral',
    text: '⏳ Pulling AI Studio data from BigQuery...',
  });
}
