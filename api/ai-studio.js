import { google } from 'googleapis';

// ─── Self-contained BQ runner (no dependency on tools.js) ──────────────────────
const BQ_PROJECT = 'bites-new-api-ga4-report';

async function runBQ(query) {
  const credentials = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON || '{}');
  const auth = new google.auth.GoogleAuth({
    credentials,
    scopes: ['https://www.googleapis.com/auth/bigquery.readonly'],
  });
  const bq = google.bigquery({ version: 'v2', auth });
  const res = await bq.jobs.query({
    projectId: BQ_PROJECT,
    requestBody: { query, useLegacySql: false, timeoutMs: 55000, location: 'US' },
  });
  const data = res.data;
  if (!data.jobComplete) throw new Error('BigQuery job did not complete');
  const fields = data.schema?.fields || [];
  return (data.rows || []).map((row) =>
    Object.fromEntries(fields.map((f, i) => [f.name, row.f[i]?.v ?? null]))
  );
}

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
  const data = filter === 'atd' ? rows.filter((r) => r.is_atd_lead === 'true') : rows;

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
      .filter((r) => r.is_atd_lead === 'true' && parseInt(r.bites_created) > 0)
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

// ─── Slash command handler ─────────────────────────────────────────────────────
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { text, response_url } = req.body;
  const filter = (text || '').trim().toLowerCase() || 'top10';

  // Run BQ query, then respond via response_url
  // Acknowledge immediately with 200 (empty body keeps Slack happy)
  res.status(200).send('');

  try {
    const rows = await runBQ(VIEW_SQL);
    const message = buildMessage(rows, filter);

    // Post result back via Slack's response_url (no bot token needed)
    await fetch(response_url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        response_type: 'in_channel',
        text: message,
      }),
    });
  } catch (err) {
    console.error('AI Studio bot error:', err);
    await fetch(response_url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        response_type: 'ephemeral',
        text: `❌ AI Studio report failed: ${err.message}`,
      }),
    });
  }
}
