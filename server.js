const express = require('express');
const fs = require('fs/promises');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, 'data');
const TASK2_FILE = path.join(DATA_DIR, 'task2_submissions.json');
const SCORE_FILE = path.join(DATA_DIR, 'task_scores.json');
const TASK3_FILE = path.join(DATA_DIR, 'task3_submissions.json');
const TASK4_FILE = path.join(DATA_DIR, 'task4_submissions.json');
const TEACHER_PASSWORD = process.env.TEACHER_PASSWORD || 'tea123';

app.use(express.json({ limit: '6mb' }));
app.use(express.static(path.join(__dirname, 'public')));

async function ensureFile(file, empty = '[]') {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try { await fs.access(file); } catch { await fs.writeFile(file, empty, 'utf8'); }
}

async function readJson(file) {
  await ensureFile(file);
  try {
    const raw = await fs.readFile(file, 'utf8');
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeJson(file, data) {
  await ensureFile(file);
  await fs.writeFile(file, JSON.stringify(data, null, 2), 'utf8');
}

function clean(value, fallback = '') {
  return String(value ?? fallback).trim().slice(0, 5000);
}

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function normalizeTask2(body = {}) {
  const s1 = Math.max(0, num(body.s1));
  const s2 = Math.max(0, num(body.s2));
  const s3 = Math.max(0, num(body.s3));
  const bonus = Math.max(0, num(body.bonus));
  const base = Math.max(0, num(body.base, s1 + s2 + s3));
  const finalScore = Math.max(0, num(body.finalScore, base + bonus));
  return {
    id: body.id || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    time: clean(body.time, new Date().toLocaleString('zh-CN')),
    name: clean(body.name, '未命名学生'),
    class: clean(body.class, '未填写'),
    group: clean(body.group, '未填写'),
    s1, s2, s3, base, bonus, finalScore,
    level: clean(body.level, '待评价'),
    task2: body.task2 || {},
    t1: body.t1 || {},
    t3: clean(body.t3, ''),
    optional: body.optional || {}
  };
}

function studentKey(record) {
  return [clean(record.name, '未命名学生'), clean(record.group, '未填写')].join('::').toLowerCase();
}

function normalizeScore(body = {}) {
  const taskId = clean(body.taskId, 'task');
  const maxScore = Math.max(0, num(body.maxScore));
  const rawScore = Math.max(0, num(body.score));
  return {
    id: `${studentKey(body)}::${taskId}`,
    studentKey: studentKey(body),
    taskId,
    taskName: clean(body.taskName, taskId),
    name: clean(body.name, '未命名学生'),
    class: clean(body.class, ''),
    group: clean(body.group, '未填写'),
    score: Math.min(rawScore, maxScore || rawScore),
    maxScore,
    level: clean(body.level, ''),
    detail: body.detail || {},
    updatedAt: new Date().toISOString()
  };
}


async function upsertTaskScore(body = {}) {
  const records = await readJson(SCORE_FILE);
  const incoming = normalizeScore(body);
  const filtered = records.filter(r => !(r.studentKey === incoming.studentKey && r.taskId === incoming.taskId));
  filtered.push(incoming);
  filtered.sort((a, b) => (a.name + a.group + a.taskId).localeCompare(b.name + b.group + b.taskId, 'zh-CN'));
  await writeJson(SCORE_FILE, filtered);
  return incoming;
}

function checkTeacherKey(req) {
  return String(req.query?.key || '') === TEACHER_PASSWORD;
}

function buildTask3Stats(submissions) {
  const totalSubmissions = submissions.length;
  const totalScore = submissions.reduce((sum, item) => sum + Number(item.score || 0), 0);
  const avgScore = totalSubmissions ? +(totalScore / totalSubmissions).toFixed(1) : 0;
  const avgAccuracy = totalSubmissions ? +((submissions.reduce((sum, item) => sum + Number(item.correct || 0), 0) / (totalSubmissions * 5)) * 100).toFixed(1) : 0;
  const fullMarkCount = submissions.filter(item => Number(item.score) === 10).length;
  const factorStats = {};
  const mistakeMap = {};
  submissions.forEach(item => {
    (item.rows || []).forEach(row => {
      const factor = row.correctFactor || '未分类';
      if (!factorStats[factor]) factorStats[factor] = { factor, total: 0, correct: 0, wrong: 0, accuracy: 0 };
      factorStats[factor].total += 1;
      if (row.isCorrect) factorStats[factor].correct += 1;
      else {
        factorStats[factor].wrong += 1;
        const key = `${row.text} → 误选为“${row.selectedFactor || '未配对'}”，正确为“${row.correctFactor}”`;
        mistakeMap[key] = (mistakeMap[key] || 0) + 1;
      }
    });
  });
  const factorAccuracy = Object.values(factorStats).map(item => ({
    ...item,
    accuracy: item.total ? +((item.correct / item.total) * 100).toFixed(1) : 0
  })).sort((a, b) => a.accuracy - b.accuracy);
  const commonIssues = Object.entries(mistakeMap).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([text, count]) => ({ text, count }));
  return { totalSubmissions, avgScore, avgAccuracy, fullMarkCount, factorAccuracy, commonIssues };
}

// 保留任务二原教师端所需接口。
app.get('/api/submissions', async (req, res) => {
  res.json(await readJson(TASK2_FILE));
});

app.post('/api/submissions', async (req, res) => {
  const records = await readJson(TASK2_FILE);
  const record = normalizeTask2(req.body);
  records.push(record);
  await writeJson(TASK2_FILE, records);
  res.status(201).json(record);
});

app.post('/api/submissions/seed', async (req, res) => {
  const records = Array.isArray(req.body.records) ? req.body.records.map(normalizeTask2) : [];
  await writeJson(TASK2_FILE, records);
  res.json({ ok: true, count: records.length });
});

app.delete('/api/submissions', async (req, res) => {
  await writeJson(TASK2_FILE, []);
  res.json({ ok: true });
});

// 新增：四个任务最终得分汇总接口。
app.get('/api/task-scores', async (req, res) => {
  const records = await readJson(SCORE_FILE);
  res.json(records);
});

app.post('/api/task-scores', async (req, res) => {
  const incoming = await upsertTaskScore(req.body);
  res.status(201).json(incoming);
});

app.delete('/api/task-scores', async (req, res) => {
  await writeJson(SCORE_FILE, []);
  res.json({ ok: true });
});


// 任务三：产业密码，保留原教师端统计，同时同步到总分汇总页。
app.post('/api/task3/submit', async (req, res) => {
  const record = {
    ...(req.body || {}),
    id: req.body?.id || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: req.body?.createdAt || new Date().toISOString(),
    studentName: clean(req.body?.studentName, '未填写姓名'),
    studentClass: clean(req.body?.studentClass, '未填写班级'),
    studentGroup: clean(req.body?.studentGroup, '未填写小组'),
    score: num(req.body?.score),
    totalScore: 10,
    correct: num(req.body?.correct),
    totalItems: 5,
    level: clean(req.body?.level, ''),
    rows: Array.isArray(req.body?.rows) ? req.body.rows : []
  };
  const records = await readJson(TASK3_FILE);
  records.unshift(record);
  await writeJson(TASK3_FILE, records.slice(0, 500));
  await upsertTaskScore({
    taskId: 'task3',
    taskName: '任务三：产业密码',
    name: record.studentName,
    class: record.studentClass,
    group: record.studentGroup,
    score: record.score,
    maxScore: 10,
    level: record.level,
    detail: { breakdown: `产业因素配对正确 ${record.correct || 0}/5。` }
  });
  res.status(201).json({ ok: true, submission: record });
});

app.get('/api/task3/submissions', async (req, res) => {
  if (!checkTeacherKey(req)) return res.status(401).json({ ok: false, message: '教师口令不正确。' });
  const submissions = await readJson(TASK3_FILE);
  res.json({ ok: true, submissions, stats: buildTask3Stats(submissions) });
});

app.post('/api/task3/clear', async (req, res) => {
  if (!checkTeacherKey(req)) return res.status(401).json({ ok: false, message: '教师口令不正确。' });
  await writeJson(TASK3_FILE, []);
  res.json({ ok: true });
});

// 任务四：发展密码，保留原教师端统计，同时同步到总分汇总页。
app.get('/api/task4/submissions', async (req, res) => {
  res.json({ records: await readJson(TASK4_FILE) });
});

app.post('/api/task4/submissions', async (req, res) => {
  const record = {
    ...(req.body || {}),
    serverTime: new Date().toISOString()
  };
  const records = await readJson(TASK4_FILE);
  records.unshift(record);
  await writeJson(TASK4_FILE, records.slice(0, 1000));
  await upsertTaskScore({
    taskId: 'task4',
    taskName: '任务四：发展密码',
    name: record.name || '未填写姓名',
    class: record.className || '未填写班级',
    group: record.groupName || '未填写小组',
    score: num(record.total),
    maxScore: 20,
    level: clean(record.level, ''),
    detail: { breakdown: `三茶分类 ${record.classifyScore || 0}/7；发展方案 ${record.plannerScore || 0}/13。` }
  });
  res.status(201).json({ ok: true, count: records.length });
});

app.delete('/api/task4/submissions', async (req, res) => {
  await writeJson(TASK4_FILE, []);
  res.json({ ok: true });
});

app.get('/task1', (req, res) => res.redirect('/task1/'));
app.get('/task2', (req, res) => res.redirect('/task2/'));
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

Promise.all([ensureFile(TASK2_FILE), ensureFile(SCORE_FILE), ensureFile(TASK3_FILE), ensureFile(TASK4_FILE)]).then(() => {
  app.listen(PORT, () => console.log(`燕子窠四任务作业总分汇总系统已启动：http://localhost:${PORT}`));
});
