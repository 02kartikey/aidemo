/**
 * NuMind — AI Report Backend Proxy
 * OpenAI API key lives here only — never in the HTML frontend.
 *
 * Setup:
 *   1. npm install
 *   2. cp .env.example .env  →  add OPENAI_API_KEY
 *   3. node server.js
 */
'use strict';
require('dotenv').config();
const express = require('express');
const cors    = require('cors');

const app  = express();
const PORT = parseInt(process.env.PORT || '3001', 10);

app.use(express.json({ limit: '128kb' }));
app.use(cors({ origin: process.env.ALLOWED_ORIGIN || '*', methods: ['GET','POST','OPTIONS'] }));

// Health check
app.get('/health', (_req, res) => res.json({
  status: 'ok', service: 'NuMind AI Backend',
  keyPresent: !!process.env.OPENAI_API_KEY,
  model: process.env.OPENAI_MODEL || 'gpt-4o',
}));

// AI Report endpoint
app.post('/api/generate-report', async (req, res) => {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey || apiKey.startsWith('sk-...')) {
    return res.status(500).json({ error: 'OPENAI_API_KEY not configured. Add it to .env and restart.' });
  }

  const { student, scores } = req.body || {};
  if (!student || !scores) return res.status(400).json({ error: 'Missing student or scores' });

  const { cpi, sea, nmap, daab } = scores;

  const cpiTop3Str = (cpi?.top3 || []).map(a => `${a.label} (${a.score}/20 - ${a.level})`).join(', ') || 'N/A';
  const cpiAllStr  = (cpi?.ranked || []).map(a => `${a.label}: ${a.score}/20 (${a.level})`).join(' | ') || 'N/A';

  const seaStr = sea ? [
    `Emotional: ${sea.domScores?.E}/20 - Category ${sea.cls?.E?.cat} (${sea.cls?.E?.level})`,
    `Social: ${sea.domScores?.S}/20 - Category ${sea.cls?.S?.cat} (${sea.cls?.S?.level})`,
    `Academic: ${sea.domScores?.A}/20 - Category ${sea.cls?.A?.cat} (${sea.cls?.A?.level})`,
    `(Lower score = better. Category A = Excellent, E = Needs Support)`,
  ].join('\n') : 'N/A';

  const nmapStr = (nmap?.dims || [])
    .map(d => `${d.abbr}: ${d.raw}/14 = Stanine ${d.stanine}/9 (${d.interp || d.label})`).join('\n') || 'N/A';

  const daabStr = Object.entries(daab || {})
    .map(([name, v]) => `${name}: ${v.raw}/${v.total} = ${v.pct}% Stanine ${v.stanine}`).join('\n') || 'N/A';

  const name = student.fullName || 'Student';
  const cls  = student.class || 'their class';

  const systemPrompt = 'You are a compassionate, expert educational psychologist and career counsellor ' +
    'with 20 years of experience advising school students in India. Write highly detailed, warm, ' +
    'personalised assessment reports that inspire confidence and give concrete actionable guidance. ' +
    'Use age-appropriate language for a school student.';

  const userPrompt = `Write a VERY DETAILED personalised assessment report for this student.
Use markdown: ## for main sections, ### for sub-sections. Minimum 900 words.
Be specific - mention the student's name and their actual scores frequently.

STUDENT: ${name} | Class: ${cls}${student.section ? ' ' + student.section : ''} | School: ${student.school || '?'} | Age: ${student.age || '?'} | Gender: ${student.gender || '?'}

MODULE 1 - CPI (Career Interest Profile)
Top 3: ${cpiTop3Str}
All scores: ${cpiAllStr}

MODULE 2 - NSEAAS (School Wellbeing - lower = better)
${seaStr}

MODULE 3 - NMAP (Personality - Stanine 1-3=Below Avg, 4-6=Avg, 7-9=Above Avg)
${nmapStr}

MODULE 4 - DAAB (Aptitude Battery)
${daabStr}

Write these sections:

## 1. 🌟 Executive Summary
3-5 warm, personalised sentences about ${name} as a learner. Highlight 2-3 standout results.

## 2. 🧠 Career Interest Deep Dive
For each of the top 3 interest areas: what it reveals about their personality, what the score level means, 2-3 specific career paths it opens, and what subjects to focus on in ${cls}.

## 3. 💬 School Wellbeing Profile
Interpret all three NSEAAS dimensions (Emotional, Social, Academic) compassionately. Affirm strong areas. For weaker areas give 1-2 specific, practical suggestions they can try this week.

## 4. 🌟 Personality Strengths
Based on NMAP stanines 6+: explain how each strength shows up in real life and how it aligns with their career interests.

## 5. 🌱 Growth Opportunities
For NMAP stanines 4 or below: one specific small habit per dimension. Keep framing positive.

## 6. 🔬 Aptitude Insights (DAAB)
Interpret each sub-test in plain language. Connect high aptitude areas to their interests. Note any powerful combinations.

## 7. 🎯 Personalised Career Roadmap
3-5 specific career paths based on the FULL picture. For each: why this student specifically suits it (cite actual scores), what to study in the next 2 years, one action to take this month.

## 8. 💡 Holistic Recommendations
5 specific personalised recommendations: study approach, extracurriculars, wellbeing, skill-building, and one fun challenge. Reference their actual results throughout.

## 9. 🌈 A Personal Message to ${name}
4-6 warm, encouraging sentences addressed directly to ${name}. Acknowledge their effort, affirm their unique strengths, inspire confidence about their future.`;

  try {
    const openaiRes = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + apiKey },
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL || 'gpt-4o',
        max_tokens: 3500,
        temperature: 0.72,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user',   content: userPrompt   },
        ],
      }),
    });

    if (!openaiRes.ok) {
      const errBody = await openaiRes.text();
      console.error(`[OpenAI] ${openaiRes.status}:`, errBody.slice(0,300));
      return res.status(502).json({ error: `OpenAI returned HTTP ${openaiRes.status}. Check your API key and billing.` });
    }

    const data    = await openaiRes.json();
    const content = data?.choices?.[0]?.message?.content;
    if (!content) return res.status(502).json({ error: 'Empty response from OpenAI' });

    const u = data.usage || {};
    console.log(`[Report] "${name}" | ${u.prompt_tokens ?? '?'} + ${u.completion_tokens ?? '?'} tokens`);
    return res.json({ report: content });

  } catch (err) {
    console.error('[Server] OpenAI fetch failed:', err.message);
    return res.status(500).json({ error: 'Server error: ' + err.message });
  }
});

app.use((_req, res) => res.status(404).json({ error: 'Not found' }));

app.listen(PORT, () => {
  console.log('\n  NuMind AI Report Backend');
  console.log(`  http://localhost:${PORT}`);
  console.log(`  OpenAI key: ${process.env.OPENAI_API_KEY ? 'CONFIGURED' : 'NOT SET - add to .env'}`);
  console.log(`  Model: ${process.env.OPENAI_MODEL || 'gpt-4o'}\n`);
});
