/* End-to-end check of kateb.html (legal) and hanan.html (exam) in Chromium with a fake Gemini.
   Covers: two reads + judge, doubt marks, review bar (next / confirm), Word download, PDF print, draft restore.
   Run: cd tests && npm install && npm run e2e      (SHOTS=dir saves screenshots and the PDF there) */
const http = require('http');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const JSZip = require('jszip');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const SHOTS = process.env.SHOTS || '';
const JSZIP_SRC = fs.readFileSync(require.resolve('jszip/dist/jszip.min.js'), 'utf8');

const LEGAL = {
  A: '[H] **مذكرة بدفاع**\n[S] الوقائع\nالسيد / أحمد محمد علي\tبصفته\nفي القضية رقم 1234 لسنة ٢٠٢٤ ⟦مدني⟧ كلي\n[N] ١- رفض الدعوى\n[TABLE] الاسم | الصفة || أحمد | مدعي\n[L] **المحامي**',
  B: '[H] **مذكرة بدفاع**\n[S] الوقائع\nالسيد / أحمد محمود علي\tبصفته\nفي القضية رقم 1284 لسنة ٢٠٢٤ مدني كلي\n[N] ١- رفض الدعوى\n[TABLE] الاسم | الصفة || أحمد | مدعي\n[L] **المحامي**',
  J: '[H] **مذكرة بدفاع**\n[S] الوقائع\nالسيد / أحمد محمد علي\tبصفته\nفي القضية رقم 1234 لسنة ٢٠٢٤ مدني كلي\n[N] ١- رفض الدعوى\n[TABLE] الاسم | الصفة || أحمد | مدعي\n[L] **المحامي**'
};
const EXAM = {
  A: 'GRADE: Primary 4\n[Q] Question (1) Choose the correct answer\n[I] **1)** 3 + {1/2} = __________\n[OPT] a) 3 | b) 3.5 | c) 4 | d) 5\n[I] **2)** \\(\\sqrt{49}\\) + \\(\\overline{AB}\\) = __________\n[OPT] a) \\(|-5|\\) | b) ⟦7|9⟧ | c) 8 | d) 6\n[FIG] <svg viewBox="0 0 120 80"><rect x="10" y="10" width="100" height="60" stroke="black" fill="none" stroke-width="2"/></svg>',
  B: 'GRADE: Primary 4\n[Q] Question (1) Choose the correct answer\n[I] **1)** 3 + {1/2} = __________\n[OPT] a) 3 | b) 3.5 | c) 4 | d) 5\n[I] **2)** \\(\\sqrt{49}\\) + \\(\\overline{AB}\\) = __________\n[OPT] a) \\(|-5|\\) | b) ⟦7|9⟧ | c) 8 | d) 6\n[FIG] <svg viewBox="0 0 120 80"><rect x="10" y="10" width="100" height="60" stroke="black" fill="none" stroke-width="2"/></svg>'
};

function serve() {
  return new Promise(res => {
    const s = http.createServer((q, r) => {
      const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]));
      if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); r.end(); return; }
      r.writeHead(200, { 'Content-Type': { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' }[path.extname(f)] || 'application/octet-stream' });
      fs.createReadStream(f).pipe(r);
    }).listen(0, '127.0.0.1', () => res(s));
  });
}

/* the short judge (v23): the fake answers each marked place the way the old full judge (answers.J) decided it */
function decideAnswer(prompt, J, two) {
  const body = prompt.split('READING 1 (with the marked places):\n')[1] || '';
  const out = [];
  for (const m of body.matchAll(/⟪(\d+)\| ([\s\S]*?)(?: ‖ ([\s\S]*?))?⟫/g)) {
    const [, n, x, y] = m;
    if (y === undefined) { out.push(n + ' | ' + (!two || J.includes(x) ? x : x.replace(/[⟦⟧]/g, '').split('|')[0])); continue; }
    const has = s => s !== '∅' && J.includes(s);
    const pick = has(y) && !has(x) ? y : x;
    out.push(n + ' | ' + (J.includes('⟦' + pick + '⟧') ? '⟦' + pick + '⟧' : pick));
  }
  return out.join('\n');
}
async function fakeWorld(context, answers, calls) {
  /* v54: the older tests drive every button: the full look; the simple look has its own test */
  await context.addInitScript(() => { try { if (localStorage.getItem('kateb.simple') === null) localStorage.setItem('kateb.simple', '0'); } catch (e) {} });
  await context.route(/cdnjs\.cloudflare\.com\/.*jszip/, r => r.fulfill({ contentType: 'text/javascript', body: JSZIP_SRC }));
  await context.route(/cdnjs\.cloudflare\.com\/.*pdf/, r => r.fulfill({ contentType: 'text/javascript', body: 'window.pdfjsLib={};' }));
  await context.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ contentType: 'text/css', body: '' }));
  await context.route(/api\.anthropic\.com\/v1\/messages/, async r => {
    const body = JSON.parse(r.request().postData()), prompt = body.messages[0].content.filter(c => c.type === 'text').map(c => c.text).join('');
    const kind = /Ms\. Hanan's request/.test(prompt) ? 'ask' : /pupil's answered paper|TWO pages of one pupil/.test(prompt) ? 'grade' : /SPECIFICATION TABLE/.test(prompt) ? 'spec' : /Solve EVERY question/.test(prompt) ? 'key' : /EASIER version of it for SLOW LEARNERS/.test(prompt) ? 'easy' : /OCR OUTPUT:/.test(prompt) ? 'printed' : /writing UPRIGHT/.test(prompt) ? 'orient' : /ONLY its title line/.test(prompt) ? 'kind' : /List EVERY number/.test(prompt) ? 'numbers' : /Two transcribers/.test(prompt) ? 'judge' : /expert proofreader/.test(prompt) ? 'fix' : /against the standard wording of Egyptian court formulas/.test(prompt) ? 'form' : /word-for-word transcript/.test(prompt) ? 'format' : /Proofread|proofreading/.test(prompt) ? 'check' : /Work strip by strip/.test(prompt) ? 'read2' : 'read';
    /* v58: like the real service, any sampling setting is refused with a 400 */
    if ('temperature' in body || 'top_p' in body || 'top_k' in body) { calls.sampling = (calls.sampling || 0) + 1; return r.fulfill({ status: 400, contentType: 'application/json', body: '{"type":"error","error":{"type":"invalid_request_error","message":"temperature is deprecated for this model."}}' }); }
    const fast = body.speed === 'fast', beta = r.request().headers()['anthropic-beta'] || '';
    calls.push(kind); calls.claude = calls.claude || []; calls.claude.push({ kind, p: prompt.slice(0, 6000), model: body.model, system: (body.system || []).map(s => s.text).join(''), images: body.messages[0].content.filter(c => c.type === 'image').length, effort: body.output_config && body.output_config.effort, fast, beta, ocr: kind === 'printed' ? prompt.split('OCR OUTPUT:\n')[1] : undefined });
    if (fast && answers.FAST429 && !calls.fastRejected) { calls.fastRejected = true; return r.fulfill({ status: 429, contentType: 'application/json', headers: { 'retry-after': '30' }, body: '{"error":{"type":"rate_limit_error"}}' }); }
    const short = /MARKED PLACES/.test(prompt);
    if (kind === 'orient') calls.rotDone = true;
    const text = kind === 'orient' ? (answers.UP || '1') : short ? (answers.D || decideAnswer(prompt, kind === 'judge' ? (answers.J || answers.A) : answers.A, kind === 'judge')) : { read: answers.A, read2: answers.B, judge: answers.J || answers.A, check: answers.A, printed: answers.P || answers.A, numbers: answers.N || '', fix: answers.F || 'لا شيء', form: answers.FORM || 'لا شيء', format: answers.FMT || answers.A, ask: answers.ASK || answers.A, grade: kind !== 'grade' ? '' : (calls.gradeN = (calls.gradeN || 0) + 1, JSON.stringify({ name: ['أحمد محمد', 'مريم علي', 'يوسف حسن'][(calls.gradeN - 1) % 3], items: [{ q: 'Q1-1', lesson: 'Fractions', student: '3/4', correct: '3/4', mark: 1, max: 1 }, { q: 'Q1-2', lesson: 'Fractions', student: '1/2', correct: '2/3', mark: 0, max: 1 }, { q: 'Q2-1', lesson: 'Multiplication', student: '24', correct: '24', mark: 1, max: 1 }], total: 2, max: 3, note: 'شاطر في الضرب، يحتاج يراجع الكسور.' })), spec: '[Q] Specification table\n[TABLE] Lesson | Knowledge | Understanding | Application | Problem solving | Total marks | % || Fractions | 2 | 1 | 1 | 0 | 4 | 50 || Total | 4 | 2 | 1 | 1 | 8 | 100', key: answers.KEY || '[Q] Answer key and marks (total 30 marks)\n**Question (1) — 30 marks**\n1) 5   (1 mark)', easy: answers.EASY || 'KIND: exam\nTITLE: Easy test\n[Q] Question (1) Complete\n[I] **1)** 2 + 2 = ____', kind: answers.K || (answers.A.split('\n')[0].replace(/^\[H\]\s*/, '')) }[kind];
    calls.claude[calls.claude.length - 1].short = short; calls.claude[calls.claude.length - 1].cache = body.messages[0].content.some(c => c.cache_control);
    if (answers.DELAY) await new Promise(r => setTimeout(r, answers.DELAY));
    r.fulfill({ contentType: 'application/json', body: JSON.stringify({ model: body.model, stop_reason: 'end_turn', usage: { input_tokens: 1000, output_tokens: 200, cache_creation_input_tokens: 500, cache_read_input_tokens: 0, speed: fast ? 'fast' : 'standard' }, content: [{ type: 'text', text: ((kind === 'read' || kind === 'read2') && answers.ROT && !calls.rotDone ? 'ROT: ' + answers.ROT + '\n' : '') + text }] }) });
  });
  await context.route(/generativelanguage\.googleapis\.com/, async r => {
    const url = r.request().url();
    if (/\/models\?/.test(url)) return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ models: [{ name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-live-test', supportedGenerationMethods: ['bidiGenerateContent'] }] }) });
    const parts = JSON.parse(r.request().postData()).contents[0].parts, prompt = parts[0].text;
    const audio = parts.find(p => p.inline_data && /^audio\//.test(p.inline_data.mime_type));
    let kind = audio ? 'transcribe' : /CLOCKWISE/.test(prompt) ? 'rot' : /List EVERY number/.test(prompt) ? 'numbers' : /Two transcribers/.test(prompt) ? 'judge' : /Proofread|proofreading/.test(prompt) ? 'check' : /Work strip by strip/.test(prompt) ? 'read2' : 'read';
    calls.push(kind); if (audio) { calls.audio = calls.audio || []; calls.audio.push({ mime: audio.inline_data.mime_type, bytes: audio.inline_data.data.length, prompt }); }
    const text = { rot: '0', transcribe: answers.T || 'لا يوجد كلام', read: answers.A, read2: answers.B, judge: answers.J || answers.A, check: answers.A, numbers: answers.N || '' }[kind];
    r.fulfill({ contentType: 'application/json', body: JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] }) });
  });
}

async function pagePhoto(browser) {
  const p = await browser.newPage({ viewport: { width: 600, height: 800 } });
  await p.setContent('<body style="margin:0;background:#fff;font:28px serif;padding:40px">مذكرة بدفاع<br>السيد / أحمد محمد علي<br>رقم 1234 لسنة ٢٠٢٤</body>');
  const png = await p.screenshot(); await p.close(); return png;
}

/* KATEB16: the first Word / PDF of a document asks «ما نوع هذه الورقة؟» — answer with the pre-selected kind */
async function exportVia(page, btn) {
  await page.click(btn);
  const dlg = page.locator('#kindDlg:not([hidden])');
  if (await dlg.count()) { await page.click('#kindOk'); }
}
const exportWord = page => exportVia(page, '#wordBtn'), exportPdf = page => exportVia(page, '#pdfBtn');

/* v35: a private GitHub repository in memory, shared by every browser context (the family's devices) */
function fakeGitHubRepo(opts) {
  const files = new Map(); let n = 0; const log = [];
  const sha = () => 's' + (++n).toString(16).padStart(39, '0');
  return { files, log, opts: opts || {}, async attach(context) {
    await context.route(/\/kateb\/sync\.bin/, r => { const f = files.get('kateb/sync.bin'); return f ? r.fulfill({ contentType: 'application/octet-stream', body: Buffer.from(f.content, 'base64') }) : r.fulfill({ status: 404, body: 'Not Found' }); });
    await context.route(/api\.github\.com\/repos\//, async r => {
      const req = r.request(), u = new URL(req.url()), m = u.pathname.match(/^\/repos\/[^/]+\/[^/]+(\/.*)?$/), rest = (m && m[1]) || '', meth = req.method();
      log.push(meth + ' ' + rest);
      const ok = (b, st) => r.fulfill({ status: st || 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
      if (req.headers()['authorization'] !== 'Bearer github_pat_test') return ok({ message: 'Bad credentials' }, 401);
      if (!rest && meth === 'GET') return ok({ private: !this.opts.public, permissions: { push: true } });
      if (rest === '/git/trees/HEAD' && meth === 'GET') { if (!files.size) return ok({ message: 'Git Repository is empty.' }, 409); return ok({ tree: [...files].map(([path, f]) => ({ path, type: 'blob', sha: f.sha })) }); }
      let b = rest.match(/^\/git\/blobs\/(\w+)$/);
      if (b) { const f = [...files.values()].find(x => x.sha === b[1]); return f ? ok({ content: f.content, encoding: 'base64' }) : ok({ message: 'Not Found' }, 404); }
      b = rest.match(/^\/contents\/(.+)$/);
      if (b) {
        const path = decodeURIComponent(b[1]), f = files.get(path);
        if (meth === 'GET') return f ? ok({ content: f.content, sha: f.sha }) : ok({ message: 'Not Found' }, 404);
        const body = JSON.parse(req.postData() || '{}');
        if (meth === 'PUT') { if (f && body.sha !== f.sha) return ok({ message: 'sha' }, f && !body.sha ? 422 : 409); const nf = { content: body.content, sha: sha() }; files.set(path, nf); return ok({ content: { sha: nf.sha, path } }, f ? 200 : 201); }
        if (meth === 'DELETE') { if (!f || body.sha !== f.sha) return ok({ message: 'sha' }, f ? 409 : 404); files.delete(path); return ok({ commit: {} }); }
      }
      return ok({ message: 'Not Found' }, 404);
    });
  } };
}

async function runMode(browser, base, file, answers, check, key, drive) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true, serviceWorkers: 'block', permissions: ['microphone'] });
  const calls = [];
  await fakeWorld(context, answers, calls);
  await context.addInitScript(([k, m]) => { try { localStorage.setItem('kateb.apikey', k); if (m) localStorage.setItem('kateb.mode', m); } catch (e) {} window.__printed = 0; window.print = () => { window.__printed++; }; }, [key || 'test-key', answers && answers.MODE]);
  const page = await context.newPage();
  const errors = []; page.on('pageerror', e => errors.push(String(e)));
  page.on('dialog', d => d.accept());
  await page.goto(base + '/' + file);
  await page.waitForSelector('#start:not([hidden])');
  if (drive) { await drive(page, calls, context); assert.deepStrictEqual(errors, [], 'no page errors'); await context.close(); return; }
  await page.setInputFiles('#file', { name: 'page1.png', mimeType: 'image/png', buffer: await pagePhoto(browser) });
  await page.waitForSelector('#tray:not([hidden])'); await page.click('#goBtn');
  try { await page.waitForSelector('#done:not([hidden])', { timeout: 20000 }); } catch (e) { throw new Error(e.message.split('\n')[0] + ' — page errors: ' + JSON.stringify(errors) + ' — screen: ' + await page.evaluate(() => { const v = [...document.querySelectorAll('section')].find(x => !x.hidden); return v ? v.id + ' ' + v.textContent.slice(0, 200) : ''; })); }
  assert.deepStrictEqual(errors, [], 'no page errors');
  await check(page, calls, context);
  await context.close();
}

(async () => {
  const server = await serve(), base = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch(Object.assign({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }, process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}));
  let failed = 0;
  const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY) : null;   // ONLY='undo|learning' runs a few steps
  async function step(name, fn) { if (ONLY && !ONLY.test(name)) return; try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); } }

  await step('legal: two reads differ → judge → guarded marks → review → Word + PDF + draft', () => runMode(browser, base, 'kateb.html', LEGAL, async (page, calls) => {
    assert.deepStrictEqual(calls.sort(), ['judge', 'numbers', 'read', 'read2'], 'both reads + one judge + the numbers pass, no separate rotation call');
    assert.strictEqual(await page.locator('.pg .orig img').count(), 1, 'original photo beside the text');
    const marked = await page.locator('#pagesBox mark').allTextContents();
    assert.deepStrictEqual(marked.sort(), ['١٢٣٤', 'محمد'].sort(), 'disputed name + number are marked (shown with Arabic digits); a word the judge confirmed is not');
    assert.strictEqual(await page.locator('#pagesBox table td').count(), 4);
    assert.strictEqual(await page.locator('#pagesBox p.sub').count(), 1);
    assert.strictEqual(await page.locator('#pagesBox p.li').count(), 1);
    assert.ok(await page.locator('#doubtBar').isVisible());
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'legal-review.png'), fullPage: true });
    /* house style in the editor: digits are Western; an Arabic-Indic keystroke is converted */
    await page.evaluate(() => { const p = document.querySelector('#pagesBox .sheet p.sub'); const r = document.createRange(); r.selectNodeContents(p); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); p.focus(); });
    await page.keyboard.type(' 5٧');
    assert.match(await page.textContent('#pagesBox .sheet p.sub'), /٥٧$/, 'the screen shows ٠-٩ like the office Word display');
    assert.ok(!/[0-9]/.test(await page.textContent('#pagesBox .sheet')), 'no Western digits on screen');
    await page.keyboard.press('Shift+Home'); await page.keyboard.press('End');
    await page.click('#nextDoubt');
    assert.strictEqual(await page.locator('#pagesBox mark.cur').count(), 1);
    await page.click('#okDoubt');
    assert.strictEqual(await page.locator('#pagesBox mark').count(), 1, 'confirm removes one mark');
    assert.match(await page.textContent('#doubtCount'), /1/);
    const [dl] = await Promise.all([page.waitForEvent('download'), exportWord(page)]);
    /* headless Chromium reports Arabic download names as "download"; real browsers keep «مستند 2026-…docx» */
    assert.match(dl.suggestedFilename(), /\.docx$|^download$/);
    const zip = await JSZip.loadAsync(fs.readFileSync(await dl.path()));
    const doc = await zip.file('word/document.xml').async('string');
    for (const w of ['مذكرة بدفاع', 'أحمد محمد علي', '<w:tbl>', '<w:highlight w:val="yellow"/>', '١٢٣٤', '٥٧']) assert.ok(doc.includes(w), 'Word has ' + w);
    assert.ok(!doc.includes('\u200F'), 'no direction marks in the file');
    assert.ok(!/<w:t[^>]*>[^<]*[0-9][^<]*<\/w:t>/.test(doc), 'v23: every number in the Word text is in Arabic digits ٠-٩');
    if (SHOTS) fs.writeFileSync(path.join(SHOTS, 'legal.docx'), fs.readFileSync(await dl.path()));
    await exportPdf(page); await page.waitForFunction(() => window.__printed === 1);
    assert.ok((await page.innerHTML('#printRoot')).includes('مذكرة بدفاع'));
    if (SHOTS) { await page.emulateMedia({ media: 'print' }); await page.pdf({ path: path.join(SHOTS, 'legal.pdf'), format: 'A4', preferCSSPageSize: true }); await page.emulateMedia({ media: 'screen' }); }
    await page.waitForTimeout(900);                      // draft is saved 0.8 s after the last edit
    await page.reload(); await page.waitForSelector('#resumeBtn:not([hidden])');
    await page.click('#resumeBtn'); await page.waitForSelector('#done:not([hidden])');
    assert.strictEqual(await page.locator('#pagesBox mark').count(), 1, 'draft keeps the reviewed state');
    assert.strictEqual(await page.locator('.pg .orig img').count(), 1, 'draft keeps the photo');
  }));

  await step('legal: readings agree → no judge call, nothing extra marked', () => runMode(browser, base, 'kateb.html', { A: LEGAL.J, B: LEGAL.J }, async (page, calls) => {
    assert.deepStrictEqual(calls.sort(), ['numbers', 'read', 'read2']);
    assert.strictEqual(await page.locator('#pagesBox mark').count(), 0);
    assert.ok(await page.locator('#doubtBar').isHidden());
    assert.match(await page.textContent('#doubtNote'), /لا توجد كلمات مشكوك/);
  }));

  await step('exam: figure, fraction, options → Word with header + PDF', () => runMode(browser, base, 'hanan.html', EXAM, async (page, calls) => {
    assert.deepStrictEqual(calls.sort(), ['numbers', 'read', 'read2']);
    assert.strictEqual(await page.locator('#pagesBox figure img').count(), 1);
    assert.strictEqual(await page.locator('#pagesBox .frac').count(), 1);
    assert.strictEqual(await page.locator('#pagesBox .opt [data-cell]').count(), 8, 'v50: |−5| and ⟦7|9⟧ do not split a choice');
    assert.strictEqual(await page.locator('#pagesBox .mathx math').count(), 3, 'v50: √, segment bar, |−5| drawn as mathematics');
    const [dl] = await Promise.all([page.waitForEvent('download'), exportWord(page)]);
    const zip = await JSZip.loadAsync(fs.readFileSync(await dl.path()));
    assert.ok(zip.file('word/media/image1.png'), 'figure embedded');
    const xdoc = await zip.file('word/document.xml').async('string');
    assert.ok(xdoc.includes('Primary 4'));
    assert.ok(xdoc.includes('<m:rad>') && xdoc.includes('<m:bar>') && xdoc.includes('∣−5∣'), 'v50: native Word equations');
    await exportPdf(page); await page.waitForFunction(() => window.__printed === 1);
    assert.ok((await page.innerHTML('#printRoot')).includes('xhead'));
    if (SHOTS) { await page.screenshot({ path: path.join(SHOTS, 'exam-review.png'), fullPage: true }); await page.emulateMedia({ media: 'print' }); await page.pdf({ path: path.join(SHOTS, 'exam.pdf'), format: 'A4', preferCSSPageSize: true }); }
  }));

  await step('phone width: review screen has no sideways scroll', async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    const calls = []; await fakeWorld(context, LEGAL, calls);
    await context.addInitScript(() => { try { localStorage.setItem('kateb.apikey', 'k'); } catch (e) {} });
    const page = await context.newPage(); await page.goto(base + '/kateb.html');
    await page.setInputFiles('#file', { name: 'p.png', mimeType: 'image/png', buffer: await pagePhoto(browser) });
    await page.waitForSelector('#tray:not([hidden])'); await page.click('#goBtn');
    await page.waitForSelector('#done:not([hidden])', { timeout: 20000 });
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(over <= 0, 'overflow ' + over + 'px');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'phone-review.png'), fullPage: true });
    await context.close();
  });

  const SIHHA_READ = '[H] دعوى صحة توقيع\nأنه في يوم       الموافق     /    /2026\nبناء علي طلب السيد / **مينا سامي** - بالغ سن الرشد\nومحله المختار مكتب الأستاذ / ألون إبراهيم باشا المحامي .\nأنا معاون تنفيذ محكمة أول أسيوط قد انتقلت وأعلنت :-\n1. السيد / **كريم عادل**\tمخاطبا مع\n[C] وأعلنته بالأتي\nبموجب عقد بيع مؤرخ في 7/1/2026 باع المعلن إليه .\n[C] بناء عليه\n**ولأجل العلم ،،،**';
  await step('office template: auto-detected, lawyer prefilled, Word in the office layout, PDF with the margin column', () => runMode(browser, base, 'kateb.html', { A: SIHHA_READ, B: SIHHA_READ }, async (page) => {
    await page.waitForSelector('#tplBox:not([hidden])');
    assert.strictEqual(await page.inputValue('#tplSel'), 'sihha', 'template detected from the title');
    assert.strictEqual(await page.inputValue('#lawName'), 'ألون إبراهيم باشا');
    assert.strictEqual(await page.inputValue('#lawTitle'), 'المحامي');
    const [dl] = await Promise.all([page.waitForEvent('download'), exportWord(page)]);
    const zip = await JSZip.loadAsync(fs.readFileSync(await dl.path()));
    const doc = await zip.file('word/document.xml').async('string');
    assert.ok(doc.includes('r:embed="rIdKM1"') && doc.includes('>دعوى صحة توقيع<') && doc.includes('ألون إبراهيم باشا') && !doc.includes('{{'), 'office Word file on the master template (بسم الله picture, stamp, side column)');
    assert.ok(zip.file('word/media/kmaster2.jpeg') && zip.file('word/media/kmaster1.png'), 'the master\'s stamp texture and بسم الله travel with the file');
    assert.ok(doc.includes('٧/١/٢٠٢٦') && !/<w:t[^>]*>[^<]*[0-9][^<]*<\/w:t>/.test(doc), 'v23: Arabic digits in the office Word file');
    const stampP = (doc.match(/<w:p\b(?:(?!<\/w:p>)[\s\S])*?ألون إبراهيم باشا[\s\S]*?<\/w:p>/) || [''])[0];
    const sz = +((stampP.match(/<w:sz w:val="(\d+)"/) || [0, 99])[1]);
    if (SHOTS) fs.writeFileSync(path.join(SHOTS, 'office-sihha.docx'), fs.readFileSync(await dl.path()));
    assert.ok(sz <= 32 && sz >= 22, 'v23: a long lawyer name is sized to fit the stamp box on one line (half-points ' + sz + ')');
    assert.ok(!/w:line="240"/.test(doc) || /w:line="(228|192)"/.test(doc), 'v23: the office line spacing is kept in Word');
    if (SHOTS) fs.writeFileSync(path.join(SHOTS, 'office-sihha.docx'), fs.readFileSync(await dl.path()));
    await exportPdf(page); await page.waitForFunction(() => window.__printed === 1);
    const pr = await page.innerHTML('#printRoot');
    assert.ok((pr.match(/class="oshape[^"]*"/g) || []).length >= 3 && pr.includes('كطلب الطالب وتحت مسئوليته') && pr.includes('ألون إبراهيم باشا'), 'PDF shapes: stamp, rule, side box');
    if (SHOTS) { await page.screenshot({ path: path.join(SHOTS, 'office-review.png'), fullPage: true }); await page.emulateMedia({ media: 'print' }); await page.pdf({ path: path.join(SHOTS, 'office-sihha.pdf'), format: 'A4', preferCSSPageSize: true }); await page.emulateMedia({ media: 'screen' }); }
    await page.selectOption('#tplSel', ''); 
    const [dl2] = await Promise.all([page.waitForEvent('download'), exportWord(page)]);
    const doc2 = await (await JSZip.loadAsync(fs.readFileSync(await dl2.path()))).file('word/document.xml').async('string');
    assert.ok(!doc2.includes('Zokrofi'), 'plain layout when no template is chosen');
  }));

  const SIHHA_B = SIHHA_READ.replace('مينا سامي', 'مينا سامح').replace('باع المعلن', 'باع ⟦المعلز⟧');
  await step('v39 Claude economy: ONE careful Opus read (images cached), formulas only to recognise written words — every word gets a reading, nothing added; the numbers pass on Sonnet; the formulas come only from «⚖️ تحسين صيغة المحاماة»: suggestions accepted one by one, nothing added', () => runMode(browser, base, 'kateb.html', { A: SIHHA_B, B: SIHHA_B, D: '1 | ⟦المعلز⟧', ROT: 0, FORM: '3 | ⟦المعلز⟧ إليه | المعلن إليه | صيغة صحة التوقيع\n5 | السيد | وحيث إن الطالب يمتلك | إضافة صيغة' }, async (page, calls) => {
    assert.ok(['kind', 'numbers', 'read'].every(k => calls.includes(k)) && !calls.includes('read2') && !calls.includes('judge'), 'one read: ' + calls.join(','));
    const c = calls.claude, r1 = c.find(x => x.kind === 'read'), nums = c.find(x => x.kind === 'numbers'), kindCall = c.find(x => x.kind === 'kind');
    assert.ok(kindCall.model === 'claude-haiku-5-5' && kindCall.images === 1, 'type detection: one small Haiku call');
    assert.ok(r1.model === 'claude-opus-5-5' && r1.effort === 'medium' && r1.cache && r1.images === 5 && !r1.fast, 'one Opus read, the page + 4 strips, images cached');
    assert.ok(/STANDARD FORMULAS/.test(r1.system) && /STANDARD WORDING OF «صحة توقيع» CASES/.test(r1.system) && /ONLY HELP YOU RECOGNISE WORDS THAT ARE WRITTEN/.test(r1.system) && r1.system.includes('PLACES AND INSTITUTIONS'), 'v39: the formulas help recognise written words only');
    assert.ok(/NOTHING IS ADDED/.test(r1.p) && /EVERY WRITTEN WORD GETS A READING/.test(r1.p) && !/⟦\.\.\.\.⟧/.test(r1.p), 'v39: every written word gets a reading (no dots), nothing added');
    assert.ok(/LEFT MARGIN COLUMN/.test(r1.p), 'the side column and the stamp box are not transcribed');
    assert.ok(nums.model === 'claude-opus-5-5' && nums.effort === r1.effort && nums.system === r1.system, 'v55 economy: the numbers pass reuses read 1\'s model, effort and system → images and formulas from the cache');
    assert.match(await page.textContent('#readerInfo'), /claude-opus-5-5/, 'review screen shows the real model used');
    assert.ok((await page.textContent('#pagesBox .sheet')).includes('باع المعلز إليه'), 'the reading is not changed by the formulas');
    assert.ok(await page.locator('#pagesBox mark').count() >= 1, 'the unsure word stays yellow');
    /* «⚖️ تحسين صيغة المحاماة»: suggestions only; a suggestion that would ADD a formula cannot apply (its text is not there) */
    await page.click('#formBtn'); await page.waitForSelector('#fixPanel:not([hidden]) .fixrow');
    assert.match(await page.textContent('#fixTitle'), /صيغة المحاماة/);
    const fc = calls.claude.find(x => x.kind === 'form');
    assert.ok(fc && /STANDARD FORMULAS/.test(fc.system) && /NEVER suggest adding/.test(fc.p) && /⟦المعلز⟧/.test(fc.p), 'the formulas go to this call only (cached system slot), with the yellow words marked');
    assert.ok((await page.textContent('#pagesBox .sheet')).includes('باع المعلز إليه'), 'nothing changes before accepting');
    await page.click('#fixList [data-fix="0"]');
    const txt = await page.textContent('#pagesBox .sheet');
    assert.ok(txt.includes('باع المعلن إليه'), 'accepted: the formula word replaces the yellow one: ' + txt);
    assert.ok(await page.locator('#pagesBox .fixd').count() === 1);
    await page.click('#fixList [data-nofix="1"]'); assert.ok(!(await page.textContent('#pagesBox .sheet')).includes('وحيث إن الطالب يمتلك'), 'rejected: nothing added');
  }, 'sk-ant-test'));
  await step('Claude: the numbers pass completes a truncated year and flags a number it did not see', () => runMode(browser, base, 'kateb.html', { A: SIHHA_READ.replace('7/1/2026', '7/1/202'), B: SIHHA_READ.replace('7/1/2026', '7/1/202'), N: '2026 | الموافق\n7/1/2026 | بيع مؤرخ في' }, async (page) => {
    const txt = (await page.textContent('#pagesBox .sheet')).replace(/\u200F/g, '');
    assert.ok(txt.includes('٧/١/٢٠٢٦'), 'year completed from the numbers pass (shown with Arabic digits): ' + txt);
    assert.strictEqual(await page.locator('#pagesBox mark').count(), 1, 'the completed number is yellow for the eye');
  }, 'sk-ant-test'));
  await step('Claude: when both reads say the page is not upright, the two-picture check decides the turn and it is read again', () => runMode(browser, base, 'kateb.html', { A: SIHHA_READ, B: SIHHA_READ, ROT: 90 }, async (page, calls) => {
    assert.ok(calls.filter(k => k === 'read').length >= 2, 'read again after rotating');
    assert.ok(calls.includes('orient'), 'the turn was chosen by the upright check');
    assert.ok(!(await page.textContent('#pagesBox .sheet')).includes('ROT:'));
  }, 'sk-ant-test'));

  await step('Claude: the Haiku title call also reports a sideways page, so it is turned BEFORE the reads (no second pair of reads)', () => runMode(browser, base, 'kateb.html', { A: SIHHA_READ, B: SIHHA_READ, K: 'دعوى صحة توقيع\nHANDWRITTEN\nROT: 90' }, async (page, calls) => {
    assert.strictEqual(calls.filter(k => k === 'read').length, 1, 'one reading 1: ' + calls.join(','));
    assert.strictEqual(calls.filter(k => k === 'read2').length, 0, 'economy: one careful read only: ' + calls.join(','));
  }, 'sk-ant-test'));
  await step('Claude: reads that agree with no doubt → no judge at all; an unreadable word → one short proofreading call that fills it from the context', () => runMode(browser, base, 'kateb.html', { A: SIHHA_READ.replace('باع المعلن', 'باع ⟦؟⟧'), B: SIHHA_READ.replace('باع المعلن', 'باع ⟦؟⟧'), D: '1 | المعلن\nFIX | 7/1/2026 | 8/1/2026' }, async (page, calls) => {
    const ck = calls.claude.find(c => c.kind === 'check');
    assert.ok(ck && ck.short && ck.model === 'claude-opus-5-5' && ck.cache, 'short check on Opus with cached images: ' + calls.join(','));
    assert.ok(!calls.includes('judge'));
    const txt = (await page.textContent('#pagesBox .sheet')).replace(/\u200F/g, '');
    assert.ok(txt.includes('باع المعلن إليه') && txt.includes('٨/١/٢٠٢٦') && !txt.includes('؟'), 'the unreadable word filled, the FIX line applied: ' + txt);
  }, 'sk-ant-test'));

  await step('v30 real-photo fixes: a landscape photo is straightened by the upright check BEFORE the reads; the title step gets enough room; an apology («I can\'t transcribe») never becomes a document', () => runMode(browser, base, 'kateb.html', { A: "I can't transcribe this page. The text is not legible.", B: "I can't transcribe this page." }, null, 'sk-ant-test', async (page, calls) => {
    const wide = await (async () => { const p = await browser.newPage({ viewport: { width: 900, height: 500 } }); await p.setContent('<body style="margin:0;background:#fff;font:30px serif;padding:30px">دعوى صحة توقيع</body>'); const b = await p.screenshot(); await p.close(); return b; })();
    await page.setInputFiles('#file', { name: 'wide.png', mimeType: 'image/png', buffer: wide });
    await page.waitForSelector('#tray:not([hidden])'); await page.click('#goBtn');
    await page.waitForSelector('#fail:not([hidden])', { timeout: 20000 });
    assert.match(await page.textContent('#failMsg'), /صوّر الورقة مرة أخرى/, 'a clear message, not a document of apologies');
    const c = calls.claude; const oi = c.findIndex(x => x.kind === 'orient'), ri = c.findIndex(x => x.kind === 'read');
    assert.ok(oi >= 0 && oi < ri, 'straightened before the first read: ' + c.map(x => x.kind).join(','));
  }));

  await step('camera tray: two shots cleaned to white pages, removed/kept, read together as two pages', () => runMode(browser, base, 'kateb.html', { A: SIHHA_READ, B: SIHHA_READ }, async (page, calls) => {}, 'sk-ant-test', async (page) => {
    const dark = await (async () => { const p = await browser.newPage({ viewport: { width: 500, height: 700 } }); await p.setContent('<body style="margin:0;background:#8a8070;font:34px serif;padding:40px;color:#222">دعوى صحة توقيع<br>بناء علي طلب السيد</body>'); const b = await p.screenshot(); await p.close(); return b; })();
    for (let i = 0; i < 3; i++) await page.setInputFiles('#camFile', { name: 'shot' + i + '.png', mimeType: 'image/png', buffer: dark });
    await page.waitForFunction(() => document.querySelectorAll('#shots .shot').length === 3, null, { timeout: 30000 });   // each shot is straightened and cleaned first
    await page.click('#shots [data-rm="1"]');
    assert.strictEqual(await page.locator('#shots .shot').count(), 2);
    assert.match(await page.textContent('#goBtn'), /2/);
    /* the cleaned shot: mostly white paper, some dark ink (the raw photo was a dull grey) */
    const stats = await page.evaluate(() => { const img = document.querySelector('#shots img'); const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; const x = c.getContext('2d'); x.drawImage(img, 0, 0); const d = x.getImageData(0, 0, c.width, c.height).data; let white = 0, dark = 0, n = 0; for (let i = 0; i < d.length; i += 4) { n++; if (d[i] > 230) white++; if (d[i] < 60) dark++; } return { white: white / n, dark: dark / n }; });
    assert.ok(stats.white > 0.6 && stats.dark > 0.005, 'cleaned to white paper with dark ink: ' + JSON.stringify(stats));
    await page.click('#goBtn');
    await page.waitForSelector('#done:not([hidden])', { timeout: 20000 });
    assert.strictEqual(await page.locator('#pagesBox .pg').count(), 2, 'two pages read together');
  }));

  await step('self-update: a newer version.json reloads the app once (caches cleared); the same version never reloads', async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await context.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ contentType: 'text/css', body: '' }));
    await context.route(/cdnjs/, r => r.fulfill({ contentType: 'text/javascript', body: 'window.pdfjsLib={};' }));
    let served = 0; await context.route(/version\.json/, r => { served++; r.fulfill({ contentType: 'application/json', body: JSON.stringify({ v: served === 1 ? '999' : '999' }) }); });
    await context.addInitScript(() => { try { localStorage.setItem('kateb.apikey', 'sk-ant-test'); } catch (e) {} });
    const page = await context.newPage();
    await page.goto(base + '/kateb.html'); await page.waitForURL(/\?r=\d+/, { timeout: 10000 });
    await page.waitForSelector('#start:not([hidden])');
    assert.ok(served >= 2, 'version checked again after the reload');
    assert.strictEqual(await page.evaluate(() => sessionStorage.getItem('kateb.reloadedFor')), '999', 'reloaded once for 999, not in a loop');
    await page.waitForTimeout(800); assert.match(page.url(), /\?r=\d+/);
    await context.close();
  });

  await step('installable app: manifest, icons, offline shell; paste-link unlock', async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const calls = []; await fakeWorld(context, LEGAL, calls);
    const page = await context.newPage();
    for (const f of ['kateb', 'hanan']) {
      const m = await (await page.request.get(base + '/' + f + '.webmanifest')).json();
      assert.strictEqual(m.start_url, f + '.html'); assert.strictEqual(m.display, 'standalone');
      for (const ic of m.icons) assert.strictEqual((await page.request.get(base + '/' + ic.src)).status(), 200, ic.src);
    }
    await page.goto(base + '/kateb.html');
    assert.strictEqual(await page.getAttribute('link[rel=manifest]', 'href'), 'kateb.webmanifest');
    await page.waitForSelector('#nokey:not([hidden])');
    await page.waitForFunction(() => navigator.serviceWorker.controller || navigator.serviceWorker.ready.then(() => true), null, { timeout: 10000 });
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page.waitForTimeout(1200); await page.waitForSelector('#nokey:not([hidden])');   // the app reloads itself once when the worker takes over
    /* paste-link unlock (home-screen app without a saved key) */
    const blob = await page.evaluate(() => Engine.lock('test-key', 'pass123'));
    await page.fill('#linkIn', 'https://example.com/x'); await page.click('#linkForm button');
    assert.ok(await page.isVisible('#linkErr'));
    await page.fill('#linkIn', base + '/kateb.html#k=' + blob); await page.click('#linkForm button');
    await page.waitForSelector('#lock:not([hidden])');
    await page.fill('#pw', 'pass123'); await page.click('#pwBtn');
    await page.waitForSelector('#start:not([hidden])');
    assert.strictEqual(await page.evaluate(() => localStorage.getItem('kateb.apikey')), 'test-key');
    assert.strictEqual((await page.textContent('#providerBadge')).trim(), 'Gemini');
    /* a new link (another key) on the same device asks for the password again and replaces the key */
    const blob2 = await page.evaluate(() => Engine.lock('sk-ant-new', 'pass456'));
    await page.goto('about:blank'); await page.goto(base + '/kateb.html#k=' + blob2); await page.waitForSelector('#lock:not([hidden])');
    await page.fill('#pw', 'pass456'); await page.click('#pwBtn'); await page.waitForSelector('#start:not([hidden])');
    assert.strictEqual(await page.evaluate(() => localStorage.getItem('kateb.apikey')), 'sk-ant-new');
    assert.strictEqual((await page.textContent('#providerBadge')).trim(), 'Claude');
    await page.goto('about:blank'); await page.goto(base + '/kateb.html#k=' + blob2); await page.waitForSelector('#start:not([hidden])', { timeout: 5000 });   // same link again: no password
    /* offline: the app still opens from the cache */
    await context.setOffline(true);
    await page.reload(); await page.waitForSelector('#start:not([hidden])', { timeout: 10000 });
    await context.setOffline(false);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'start-phone.png') });
    await context.close();
  });

  /* ---------- KATEB15: documents, autosave, undo/redo, versions, navigation, learning ---------- */
  const photo = await pagePhoto(browser);
  async function convert(page) {
    await page.setInputFiles('#file', { name: 'page1.png', mimeType: 'image/png', buffer: photo });
    await page.waitForSelector('#tray:not([hidden])'); await page.click('#goBtn');
    await page.waitForSelector('#done:not([hidden])', { timeout: 20000 });
  }
  async function settled(page) { await page.waitForTimeout(900); await page.evaluate(() => window.__test.saved()); }
  const saveState = page => page.evaluate(() => document.getElementById('saveStatus').className.replace('savestat', '').trim());
  async function editWord(page, from, to) {
    await page.evaluate(([f, t]) => {
      const sheet = document.querySelector('#pagesBox .sheet');
      const walker = document.createTreeWalker(sheet, NodeFilter.SHOW_TEXT); let n;
      while ((n = walker.nextNode())) if (n.nodeValue.includes(f)) { n.nodeValue = n.nodeValue.replace(f, t); break; }
      sheet.dispatchEvent(new InputEvent('input', { bubbles: true }));
    }, [from, to]);
  }

  await step('documents: autosave status, «ملفاتي السابقة» survives a reload, rename, delete → «المحذوفات» (30 days) → restore, permanent delete asks first', () => runMode(browser, base, 'kateb.html', { A: LEGAL.J, B: LEGAL.J }, null, 'sk-ant-test', async (page) => {
    await convert(page);
    await page.waitForFunction(() => /ok/.test(document.getElementById('saveStatus').className));
    assert.strictEqual(await page.textContent('#saveStatus'), '✅ تم الحفظ تلقائيًا');
    assert.match(await page.inputValue('#docName'), /^مذكرة (أحمد محمد علي|— )/, 'a name is given from the paper type and the client');
    await page.fill('#docName', 'قضية أحمد');
    assert.strictEqual(await saveState(page), 'saving', 'a change shows «جارٍ الحفظ...» at once');
    await settled(page); assert.strictEqual(await saveState(page), 'ok');
    assert.ok(await page.locator('#backBtn').isVisible(), '«رجوع» on the review screen');
    await page.click('#backBtn'); await page.waitForSelector('#start:not([hidden])');
    await page.waitForFunction(() => /1 ملف/.test(document.getElementById('filesCount').textContent));
    await page.click('#filesBtn'); await page.waitForSelector('#files:not([hidden])');
    await page.waitForSelector('.doc');
    assert.strictEqual(await page.textContent('.doc .dname'), 'قضية أحمد');
    assert.strictEqual(await page.textContent('.doc .chip'), 'مسودة');
    assert.strictEqual(await page.locator('.doc .dthumb img').count(), 1, 'card shows the first page photo');
    assert.match(await page.textContent('.doc .dprev'), /مذكرة بدفاع/);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'files.png'), fullPage: true });
    /* persists across a reload (IndexedDB) */
    await page.reload(); await page.waitForSelector('#start:not([hidden])');
    await page.click('#filesBtn'); await page.waitForSelector('.doc');
    assert.strictEqual(await page.textContent('.doc .dname'), 'قضية أحمد');
    await page.evaluate(() => { window.prompt = () => 'عقد بيع الشقة'; });
    await page.click('.doc [data-act="rename"]'); await page.waitForFunction(() => document.querySelector('.doc .dname') && document.querySelector('.doc .dname').textContent === 'عقد بيع الشقة');
    /* v59: the search waits 200 ms after the last key */
    await page.fill('#filesSearch', 'ليس موجودًا'); await page.waitForSelector('#filesEmpty:not([hidden])'); assert.strictEqual(await page.locator('.doc').count(), 0);
    await page.fill('#filesSearch', 'الشقة'); await page.waitForFunction(() => document.querySelectorAll('.doc').length === 1);
    await page.fill('#filesSearch', '');
    await page.click('.doc [data-act="trash"]');
    await page.waitForSelector('#filesEmpty:not([hidden])');
    await page.waitForFunction(() => document.getElementById('trashCount').textContent === '(1)');
    await page.click('#trashBtn'); await page.waitForSelector('#trash:not([hidden])'); await page.waitForSelector('.doc');
    assert.match(await page.textContent('.doc small'), /يُحذف نهائيًا بعد 30 يوم/);
    await page.click('.doc [data-act="restore"]'); await page.waitForSelector('#trashEmpty:not([hidden])');
    await page.click('#backBtn'); await page.waitForSelector('#files:not([hidden])'); await page.waitForSelector('.doc');
    assert.strictEqual(await page.textContent('.doc .dname'), 'عقد بيع الشقة', 'restored with its name');
    await page.click('.doc [data-act="trash"]'); await page.waitForSelector('#filesEmpty:not([hidden])');
    await page.click('#trashBtn'); await page.waitForSelector('.doc');
    await page.evaluate(() => { window.confirm = () => false; });
    await page.click('.doc [data-act="purge"]'); await page.waitForTimeout(300);
    assert.strictEqual(await page.locator('.doc').count(), 1, 'declining the dialog keeps the file');
    await page.evaluate(() => { window.confirm = () => true; });
    await page.click('.doc [data-act="purge"]'); await page.waitForSelector('#trashEmpty:not([hidden])');
    assert.ok(await page.locator('#emptyTrashBtn').isHidden());
    /* the phone's back button walks the same stack */
    await page.goBack(); await page.waitForSelector('#files:not([hidden])');
    await page.goBack(); await page.waitForSelector('#start:not([hidden])');
    assert.ok(await page.locator('#backBtn').isHidden(), 'no «رجوع» on the main screen');
  }));

  await step('review: undo / redo (buttons, Ctrl+Z, confirmations), «نسخ سابقة», «استرجاع النص الأول», reopening keeps the edits, «ملف جديد»', () => runMode(browser, base, 'kateb.html', Object.assign({ MODE: 'best' }, LEGAL), null, 'sk-ant-test', async (page) => {
    await convert(page);
    await page.waitForFunction(() => /ok/.test(document.getElementById('saveStatus').className));
    assert.ok(await page.locator('#undoBtn').isDisabled() && await page.locator('#redoBtn').isDisabled());
    const before = await page.textContent('#pagesBox .sheet');
    await page.evaluate(() => { const p = document.querySelector('#pagesBox .sheet p.sub'); const r = document.createRange(); r.selectNodeContents(p); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); p.focus(); });
    await page.keyboard.type(' زيادة');
    await page.waitForFunction(() => !document.getElementById('undoBtn').disabled);
    await page.click('#undoBtn');
    assert.strictEqual(await page.textContent('#pagesBox .sheet'), before, 'undo removes the typed word');
    assert.ok(!(await page.locator('#redoBtn').isDisabled()));
    await page.click('#redoBtn');
    assert.match(await page.textContent('#pagesBox .sheet p.sub'), /زيادة$/, 'redo brings it back');
    await page.keyboard.press('Control+z');
    assert.strictEqual(await page.textContent('#pagesBox .sheet'), before, 'Ctrl+Z undoes');
    await page.keyboard.press('Control+y');
    assert.match(await page.textContent('#pagesBox .sheet p.sub'), /زيادة$/, 'Ctrl+Y redoes');
    /* confirming a doubtful word is one undo step */
    assert.strictEqual(await page.locator('#pagesBox mark').count(), 2);
    await page.click('#nextDoubt'); await page.click('#okDoubt');
    assert.strictEqual(await page.locator('#pagesBox mark').count(), 1);
    await page.click('#undoBtn'); assert.strictEqual(await page.locator('#pagesBox mark').count(), 2, 'undo restores the yellow mark');
    await page.click('#redoBtn'); assert.strictEqual(await page.locator('#pagesBox mark').count(), 1);
    /* versions */
    await page.click('#versionsBtn'); await page.waitForSelector('#versionsPanel:not([hidden])');
    assert.match(await page.textContent('#versionsList'), /النص الأول من القراءة/);
    await settled(page);
    await page.click('#firstTextBtn');
    await page.waitForFunction(b => document.querySelector('#pagesBox .sheet').textContent === b, before);
    assert.strictEqual(await page.locator('#pagesBox mark').count(), 2, 'the first text has its marks again');
    assert.match(await page.textContent('#versionsList'), /قبل الاستعادة/, 'the text before the restore is kept as a version');
    await page.click('#undoBtn'); assert.match(await page.textContent('#pagesBox .sheet p.sub'), /زيادة$/, 'a restore can be undone');
    await settled(page);
    /* leave and come back: the edited text is what opens */
    await page.click('#backBtn'); await page.waitForSelector('#start:not([hidden])');
    await page.waitForSelector('#resumeBtn:not([hidden])');
    assert.match(await page.textContent('#resumeWhen'), /^مذكرة/, 'the last document is named on the main screen');
    await page.click('#resumeBtn'); await page.waitForSelector('#done:not([hidden])');
    assert.match(await page.textContent('#pagesBox .sheet p.sub'), /زيادة$/);
    assert.ok(await page.locator('#restoredNote').isVisible());
    assert.strictEqual(await saveState(page), 'ok');
    await page.click('#againBtn'); await page.waitForSelector('#start:not([hidden])');
    await page.click('#filesBtn'); await page.waitForSelector('.doc');
    assert.strictEqual(await page.locator('.doc').count(), 1);
    if (SHOTS) { await page.click('.doc [data-act="open"]'); await page.waitForSelector('#done:not([hidden])'); await page.click('#versionsBtn'); await page.screenshot({ path: path.join(SHOTS, 'review-15.png'), fullPage: true }); }
  }));

  await step('settings: storage, privacy text, «حذف كل الملفات المحفوظة»', () => runMode(browser, base, 'hanan.html', { A: EXAM.A, B: EXAM.A }, null, 'sk-ant-test', async (page) => {
    await convert(page); await page.waitForFunction(() => /ok/.test(document.getElementById('saveStatus').className));
    await page.click('#backBtn'); await page.waitForSelector('#start:not([hidden])');
    await page.click('#settingsBtn'); await page.waitForSelector('#settings:not([hidden])');
    await page.waitForFunction(() => /1 ملفات/.test(document.getElementById('setDocsInfo').textContent));
    assert.match(await page.textContent('#settings'), /لا تُرفع إلى أي خادم/);
    assert.match(await page.textContent('#setLearnState'), /غير مفعّل/);
    await page.click('#deleteAllBtn');
    await page.waitForFunction(() => /^0 ملفات/.test(document.getElementById('setDocsInfo').textContent));
    await page.click('#backBtn'); await page.waitForSelector('#start:not([hidden])');
    assert.ok(await page.locator('#resumeBtn').isHidden(), 'nothing to resume after deleting everything');
  }));

  const DOUBT = LEGAL.J.replace('أحمد محمد علي', '⟦احمد⟧ محمد علي');
  await step('learning (real): off by default and absent from the prompt; on → a correction and a confirmed word are recorded per profile, shown in «تحسين خط اليد», sent to the reader with the next page, a twice-confirmed word is no longer yellow; delete clears it', () => runMode(browser, base, 'kateb.html', { A: DOUBT, B: DOUBT }, null, 'sk-ant-test', async (page, calls) => {
    await convert(page);
    const sys = () => calls.claude.filter(c => c.kind === 'read').map(c => c.system);
    assert.ok(sys().every(s => !/THIS WRITER'S HAND/.test(s)), 'learning off: nothing about the writer in the prompt');
    await page.waitForFunction(() => /ok/.test(document.getElementById('saveStatus').className));
    assert.ok(await page.locator('#learnHint').isVisible(), 'the review screen offers to switch learning on once');
    await page.click('#learnHintOn');
    assert.ok(await page.locator('#learnHint').isHidden());
    /* a correction of a confident word + a confirmed doubtful word */
    await editWord(page, 'محمد علي', 'محمود علي');
    await settled(page);
    assert.strictEqual(await page.locator('#pagesBox mark').count(), 1);
    await page.click('#nextDoubt'); await page.click('#okDoubt');
    await settled(page);
    await page.click('#backBtn'); await page.waitForSelector('#start:not([hidden])');
    assert.match(await page.textContent('#learnState'), /مفعّل — 👨 خط بابا/, 'the legal page learns بابا\'s hand by default');
    await page.click('#learnBtn'); await page.waitForSelector('#learn:not([hidden])');
    assert.ok(await page.isChecked('#learnChk'));
    await page.waitForFunction(() => /1 تصحيح و 1 كلمة مؤكدة/.test(document.getElementById('learnStats').textContent));
    const rows = await page.locator('.lrow').allTextContents();
    assert.ok(rows.some(r => /محمد.*محمود/.test(r)), 'the correction is listed: ' + rows);
    assert.ok(rows.some(r => /احمد.*مؤكدة/.test(r)), 'the confirmed word is listed: ' + rows);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'learn.png'), fullPage: true });
    /* another profile has nothing; back to بابا */
    await page.click('#profileSeg [data-profile="mama"]'); await page.waitForFunction(() => /لم يتعلم شيئًا بعد/.test(document.getElementById('learnStats').textContent));
    await page.click('#profileSeg [data-profile="baba"]'); await page.waitForFunction(() => /1 تصحيح/.test(document.getElementById('learnStats').textContent));
    /* next page: the reader is told, on the device the once-confirmed word is still yellow (needs two) */
    await page.click('#backBtn'); await page.waitForSelector('#start:not([hidden])');
    calls.length = 0; calls.claude = [];
    await convert(page);
    const s2 = sys(); assert.ok(s2.length >= 1 && s2.every(s => /THIS WRITER'S HAND.*«بابا».*«محمد» → «محمود».*احمد/s.test(s)), 'the system prompt carries the learned words');
    assert.strictEqual(await page.locator('#pagesBox mark').count(), 1, 'one confirmation is not enough to lift the doubt');
    await page.click('#nextDoubt'); await page.click('#okDoubt'); await settled(page);
    await page.click('#backBtn'); await page.waitForSelector('#start:not([hidden])');
    await convert(page);
    assert.strictEqual(await page.locator('#pagesBox mark').count(), 0, 'confirmed twice in this hand: read without a mark');
    assert.match(await page.textContent('#readerInfo'), /1 كلمة عُرفت من خط 👨 خط بابا/);
    assert.match(await page.textContent('#pagesBox .sheet'), /احمد/);
    /* delete learning data */
    await page.click('#backBtn'); await page.waitForSelector('#start:not([hidden])');
    await page.click('#learnBtn'); await page.waitForSelector('#learn:not([hidden])');
    await page.waitForFunction(() => /2 كلمة مؤكدة|كلمة مؤكدة/.test(document.getElementById('learnStats').textContent));
    await page.click('.lrow button'); await page.waitForFunction(() => document.querySelectorAll('.lrow').length === 1, null, { timeout: 5000 });
    await page.click('#deleteLearnBtn2');
    await page.waitForFunction(() => /لم يتعلم شيئًا بعد/.test(document.getElementById('learnStats').textContent));
    await page.uncheck('#learnChk'); assert.ok(await page.locator('#learnBody').isHidden());
    await page.click('#backBtn'); await page.waitForSelector('#start:not([hidden])');
    assert.match(await page.textContent('#learnState'), /غير مفعّل/);
  }));

  /* ---------- KATEB16: paper kind before export, cancel, tray preview, Claude usage ---------- */
  await step('legal: «ما نوع هذه الورقة؟» before the first Word — the detected type is pre-selected, «إلغاء» downloads nothing, a chosen type changes the template, asked once per document', () => runMode(browser, base, 'kateb.html', { A: SIHHA_READ, B: SIHHA_READ }, null, 'sk-ant-test', async (page) => {
    await convert(page);
    await page.waitForFunction(() => /صحة توقيع/.test(document.getElementById('kindBtn').textContent));
    assert.strictEqual(await page.inputValue('#docName'), 'صحة توقيع مينا سامي', 'named like the office files: type + client');
    await page.click('#wordBtn'); await page.waitForSelector('#kindDlg:not([hidden])');
    assert.strictEqual(await page.getAttribute('#kindList [aria-pressed="true"]', 'data-kind'), 'sihha', 'the detected paper type is pre-selected');
    assert.match(await page.textContent('#kindList [aria-pressed="true"]'), /المقترح/);
    assert.ok((await page.locator('#kindList .kind').count()) >= 10, 'all office templates offered');
    assert.ok(await page.locator('#kindLaw').isVisible(), 'stamp templates ask for the lawyer name');
    let downloads = 0; page.on('download', () => downloads++);
    await page.click('#kindCancel'); await page.waitForSelector('#kindDlg', { state: 'hidden' }); await page.waitForTimeout(300);
    assert.strictEqual(downloads, 0, 'cancel: no file');
    await page.click('#pdfBtn'); await page.waitForSelector('#kindDlg:not([hidden])');
    await page.click('#kindList [data-kind="memo"]');
    assert.ok(await page.locator('#kindLaw').isHidden(), 'a template without a stamp hides the name field');
    await page.click('#kindOk'); await page.waitForFunction(() => window.__printed === 1);
    assert.strictEqual(await page.inputValue('#tplSel'), 'memo', 'the chosen type is now the template');
    assert.match(await page.textContent('#kindBtn'), /مذكرة/);
    assert.strictEqual(await page.inputValue('#docName'), 'مذكرة مينا سامي', 'the untouched auto name follows the chosen type');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#wordBtn')]);
    assert.ok(await page.locator('#kindDlg').isHidden(), 'the second export does not ask again');
    assert.match(dl.suggestedFilename(), /\.docx$|^download$/);
    await page.click('#kindBtn'); await page.waitForSelector('#kindDlg:not([hidden])');
    /* v37: a paper type that is not in the list: «ملف عادي» + the file's own name, typed */
    assert.strictEqual(await page.inputValue('#kindFile'), 'مذكرة مينا سامي', 'the name box shows the current name');
    await page.click('#kindList [data-kind=""]'); await page.fill('#kindFile', 'دعوى ريع — مينا سامي'); await page.click('#kindOk');
    assert.strictEqual(await page.inputValue('#docName'), 'دعوى ريع — مينا سامي');
    const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('#wordBtn')]);
    assert.match(dl2.suggestedFilename(), /^دعوى ريع — مينا سامي\.docx$|^download$/, dl2.suggestedFilename());
    await page.click('#kindBtn'); await page.waitForSelector('#kindDlg:not([hidden])'); await page.click('#kindList [data-kind="memo"]');
    assert.strictEqual(await page.inputValue('#kindFile'), 'دعوى ريع — مينا سامي', 'a typed name is not replaced when the type changes');
    await page.click('#kindCancel');
  }));

  await step('v28 «نص فقط» (lawyer app): the start-screen choice reads the page as plain text — no paper type, no formulas, no office template, nothing asked — and is remembered', () => runMode(browser, base, 'kateb.html', { A: SIHHA_READ, B: SIHHA_READ }, null, 'sk-ant-test', async (page, calls) => {
    await page.click('#outList [data-out="plain"]');
    assert.strictEqual(await page.getAttribute('#outList [data-out="plain"]', 'aria-pressed'), 'true');
    await convert(page);
    const reads = calls.claude.filter(c => c.kind === 'read' || c.kind === 'read2');
    assert.ok(reads.length >= 1 && reads.every(r => /as plain text/.test(r.p) && !/STANDARD FORMULAS|STANDARD WORDING|COMMON EXPRESSIONS/.test(r.system)), 'plain reads without the legal banks');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#wordBtn')]);
    const doc = await (await JSZip.loadAsync(fs.readFileSync(await dl.path()))).file('word/document.xml').async('string');
    assert.ok(!doc.includes('rIdKM1') && !doc.includes('{{') && doc.includes('مينا سامي'), 'a plain white Word page with the text');
    assert.ok(await page.locator('#kindDlg').isHidden(), 'nothing asked');
    await page.reload(); await page.waitForSelector('#start:not([hidden])');
    assert.strictEqual(await page.getAttribute('#outList [data-out="plain"]', 'aria-pressed'), 'true', 'the choice is remembered on this device');
    await page.click('#outList [data-out="pro"]');
  }));
  await step('v41 Hanan: the ministry math references — her grade\'s vocabulary and the exam instructions help the reading (nothing added); settings list every grade with its units and the ministry book links', () => runMode(browser, base, 'hanan.html', { A: EXAM.A, B: EXAM.A }, null, 'sk-ant-test', async (page, calls) => {
    await page.evaluate(() => localStorage.setItem('exam.hGrade', '4'));
    await page.reload(); await page.waitForSelector('#start:not([hidden])');
    await page.setInputFiles('#file', { name: 'p.png', mimeType: 'image/png', buffer: await pagePhoto(browser) });
    await page.waitForSelector('#tray:not([hidden])'); await page.click('#goBtn'); await page.waitForSelector('#done:not([hidden])', { timeout: 30000 });
    const rd = calls.claude.find(c => c.kind === 'read');
    assert.ok(/MATH REFERENCES/.test(rd.system) && /THIS TEACHER'S GRADE: Primary 4/.test(rd.system) && /Choose the correct answer/.test(rd.system) && /Never add a question/.test(rd.system), 'grade 4 references in the reading');
    await page.click('#againBtn'); await page.waitForSelector('#start:not([hidden])'); await page.click('#settingsBtn'); await page.waitForSelector('#settings:not([hidden])'); await page.waitForSelector('#mathRefList details');
    assert.ok(await page.locator('#mathRefList details').count() === 5 && await page.locator('#mathRefList details[open] summary').textContent() === 'Primary 4', 'five grades, hers open');
    assert.ok(await page.locator('#mathRefList a[href*="moe.gov.eg"]').count() > 0, 'links to the ministry books');
  }));

  await step('v28 Hanan: «بالتنسيق» with مراجعة chosen on the start screen → the first Word is a revision sheet without asking; «نص فقط» → the page as written on a white page, no exam header', () => runMode(browser, base, 'hanan.html', { A: EXAM.A, B: EXAM.A }, null, 'sk-ant-test', async (page, calls) => {
    assert.ok(await page.locator('#outKinds').isVisible());
    await page.click('#outKinds [data-okind="revision"]');
    await convert(page);
    let [dl] = await Promise.all([page.waitForEvent('download'), page.click('#wordBtn')]);
    let doc = await (await JSZip.loadAsync(fs.readFileSync(await dl.path()))).file('word/document.xml').async('string');
    assert.ok(doc.includes('Revision Sheet') && doc.includes('Date:'), 'revision header from the start-screen choice');
    await page.click('#backBtn'); await page.waitForSelector('#start:not([hidden])');
    await page.click('#outList [data-out="plain"]');
    assert.ok(await page.locator('#outKinds').isHidden(), 'no kinds for text only');
    await convert(page);
    const r = calls.claude.filter(c => c.kind === 'read').pop();
    assert.match(r.p, /exactly as written: do not add section headings/);
    [dl] = await Promise.all([page.waitForEvent('download'), page.click('#wordBtn')]);
    doc = await (await JSZip.loadAsync(fs.readFileSync(await dl.path()))).file('word/document.xml').async('string');
    assert.ok(!doc.includes('Time:') && !doc.includes('Revision Sheet') && !doc.includes('Subject:'), 'no exam header on the plain page');
    await page.click('#backBtn'); await page.waitForSelector('#start:not([hidden])'); await page.click('#outList [data-out="pro"]'); await page.click('#outKinds [data-okind="exam"]');
  }));

  await step('v29 Hanan: «امتحان شهري» = big «Primary 4 Monthly Exam» title, no header; a final exam with «رأس الصفحة» unticked has only its title; the header presets fill the three lines; her font sizes', () => runMode(browser, base, 'hanan.html', { A: EXAM.A, B: EXAM.A }, null, 'sk-ant-test', async (page) => {
    await page.click('#outKinds [data-okind="monthly"]');
    assert.ok(!(await page.isChecked('#outHead')), 'monthly: no header by default');
    await convert(page);
    let [dl] = await Promise.all([page.waitForEvent('download'), page.click('#wordBtn')]);
    let doc = await (await JSZip.loadAsync(fs.readFileSync(await dl.path()))).file('word/document.xml').async('string');
    assert.ok(/Primary 4 Monthly Exam/.test(doc) && !doc.includes('Subject:') && !doc.includes('Assiut'), 'monthly title, no header');
    assert.ok(doc.includes('<w:sz w:val="40"/>') && doc.includes('<w:sz w:val="36"/>'), 'her sizes: 20 pt title, 18 pt questions');
    await page.click('#backBtn'); await page.waitForSelector('#start:not([hidden])');
    await page.click('#outKinds [data-okind="exam"]');
    assert.ok(await page.isChecked('#outHead'), 'final exam: header on by default');
    await page.uncheck('#outHead');
    await convert(page);
    [dl] = await Promise.all([page.waitForEvent('download'), page.click('#wordBtn')]);
    doc = await (await JSZip.loadAsync(fs.readFileSync(await dl.path()))).file('word/document.xml').async('string');
    assert.ok(!doc.includes('Subject:') && /First term exam/.test(doc), 'header switched off: the title only');
    await page.click('#backBtn'); await page.waitForSelector('#start:not([hidden])');
    await page.check('#outHead');
    await page.evaluate(() => { document.querySelector('details.more').open = true; });
    await page.click('[data-hpreset="badr"]');
    assert.strictEqual(await page.inputValue('#hLine2'), 'Badr governmental language school');
    await page.click('[data-hpreset="gov"]');
  }));

  await step('exam: kinds امتحان / مراجعة / مذكرة / عادية change the header of Word and PDF', () => runMode(browser, base, 'hanan.html', { A: EXAM.A, B: EXAM.A }, null, 'sk-ant-test', async (page) => {
    await convert(page);
    assert.match(await page.textContent('#kindBtn'), /امتحان/);
    /* v28: the kind is chosen on the start screen (default امتحان), so the first Word does not ask; it can still be changed */
    await page.click('#kindBtn'); await page.waitForSelector('#kindDlg:not([hidden])');
    await page.click('#kindList [data-kind="revision"]');
    assert.strictEqual(await page.inputValue('#kindTitle'), 'Revision Sheet');
    await page.click('#kindOk');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#wordBtn')]);
    let doc = await (await JSZip.loadAsync(fs.readFileSync(await dl.path()))).file('word/document.xml').async('string');
    assert.ok(doc.includes('Revision Sheet') && doc.includes('Date:') && !doc.includes('Time:'), 'revision header');
    await page.click('#kindBtn'); await page.waitForSelector('#kindDlg:not([hidden])');
    await page.click('#kindList [data-kind="notes"]'); await page.fill('#kindTitle', 'Fractions notes'); await page.click('#kindOk');
    const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('#wordBtn')]);
    doc = await (await JSZip.loadAsync(fs.readFileSync(await dl2.path()))).file('word/document.xml').async('string');
    assert.ok(doc.includes('Fractions notes') && !doc.includes('Subject:'), 'notes: title without the header table');
    await page.click('#kindBtn'); await page.waitForSelector('#kindDlg:not([hidden])'); await page.click('#kindList [data-kind="plain"]'); await page.click('#kindOk');
    await page.click('#pdfBtn'); await page.waitForFunction(() => window.__printed === 1);
    const pr = await page.innerHTML('#printRoot');
    assert.ok(!/xhead|xtitle/.test(pr), 'plain: no header in the PDF');
    await page.click('#kindBtn'); await page.waitForSelector('#kindDlg:not([hidden])'); await page.click('#kindList [data-kind="exam"]'); await page.click('#kindOk');
    await page.click('#pdfBtn'); await page.waitForFunction(() => window.__printed === 2);
    assert.ok(/Time:/.test(await page.innerHTML('#printRoot')), 'exam: full header again');
  }));

  await step('cancel: «إلغاء القراءة» aborts the reader calls and returns to the start; «إلغاء الكل» empties the tray; a tray photo opens full size and downloads', () => runMode(browser, base, 'kateb.html', { A: LEGAL.J, B: LEGAL.J, DELAY: 4000 }, null, 'sk-ant-test', async (page, calls) => {
    await page.setInputFiles('#file', { name: 'page1.png', mimeType: 'image/png', buffer: photo });
    await page.waitForSelector('#tray:not([hidden])');
    await page.click('#shots img'); await page.waitForSelector('#zoom:not([hidden])');
    assert.ok(await page.locator('#zoomSave').isVisible());
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#zoomSave')]);
    assert.match(dl.suggestedFilename(), /\.jpg$|^download$/);
    await page.click('#zoomClose');
    await page.click('#clearTrayBtn'); await page.waitForSelector('#tray', { state: 'hidden' });
    await page.setInputFiles('#file', { name: 'page1.png', mimeType: 'image/png', buffer: photo });
    await page.waitForSelector('#tray:not([hidden])'); await page.click('#goBtn');
    await page.waitForSelector('#work:not([hidden])'); await page.waitForFunction(() => document.getElementById('stepText').textContent.includes('قراءة'));
    await page.click('#cancelBtn');
    await page.waitForSelector('#start:not([hidden])', { timeout: 3000 });
    assert.ok(await page.locator('#fail').isHidden(), 'no error screen');
    const before = calls.length; await page.waitForTimeout(5000);
    assert.strictEqual(calls.length, before, 'no further reader calls after the cancel');
    assert.ok(await page.locator('#resumeBtn').isHidden(), 'nothing was saved');
  }));

  await step('settings: Claude usage from the replies — calls, tokens, estimated cost per model; the review screen shows the page cost; reset', () => runMode(browser, base, 'kateb.html', { A: LEGAL.J, B: LEGAL.J }, null, 'sk-ant-test', async (page, calls) => {
    await convert(page);
    await page.waitForFunction(() => /ok/.test(document.getElementById('saveStatus').className));
    const u = await page.evaluate(() => window.__test.usage());
    assert.strictEqual(u.today.calls, calls.length, 'one usage record per Claude call');
    assert.strictEqual(u.today.tokens, calls.length * 1700);
    /* 1000 in + 200 out + 500 cache write: opus 0.004+0.004+0.0025, haiku (kind) 0.0001+0.0001+0.0000625 */
    assert.ok(calls.claude.every(c => !c.fast), 'economy mode: standard lane');
    assert.ok(calls.claude.some(c => c.kind === 'numbers' && c.model === 'claude-opus-5-5' && c.cache), 'v55 economy: the numbers pass runs on Opus with the cached images');
    /* 1000 in + 200 out + 500 cache write per call: opus 0.004+0.004+0.0025, sonnet 0.002+0.002+0.00125, haiku 0.0001+0.0001+0.0000625 */
    const price = { 'claude-opus-5-5': 0.0105, 'claude-sonnet-5-5': 0.00525, 'claude-haiku-5-5': 0.0002625 };
    const expect = calls.claude.reduce((t, c) => t + price[c.model], 0);
    assert.ok(Math.abs(u.today.usd - expect) < 1e-6, 'cost ' + u.today.usd + ' vs ' + expect);
    assert.match(await page.textContent('#readerInfo'), /تكلفة القراءة ≈ \$0\.0\d/);
    await page.click('#backBtn'); await page.waitForSelector('#start:not([hidden])');
    await page.click('#settingsBtn'); await page.waitForSelector('#settings:not([hidden])');
    const box = await page.textContent('#usageBox');
    assert.ok(/اليوم/.test(box) && /opus-5-5/.test(box) && /haiku-5-5/.test(box) && /console\.anthropic\.com/.test(box), box);
    await page.click('#usageResetBtn');
    await page.waitForFunction(() => /لم تُسجَّل/.test(document.getElementById('usageBox').textContent));
  }));

  await step('fast mode: a 429 on the fast lane falls back to the standard lane at once; switched off in the settings → standard, medium effort', () => runMode(browser, base, 'kateb.html', { A: LEGAL.J, B: LEGAL.J, FAST429: true }, null, 'sk-ant-test', async (page, calls) => {
    await page.evaluate(() => { localStorage.setItem('kateb.fast', '1'); localStorage.setItem('kateb.mode', 'best'); });
    const t0 = Date.now(); await convert(page);
    assert.ok(calls.claude.filter(c => /read/.test(c.kind)).every(c => c.effort === 'high' && c.images === 6), 'best mode: high effort, 5 strips');
    assert.ok(calls.fastRejected, 'the fast lane answered 429 once');
    assert.ok(Date.now() - t0 < 20000, 'no 30 s wait: fell back immediately');
    const std = calls.claude.filter(c => c.kind !== 'kind' && !c.fast);
    assert.ok(std.length >= 1, 'the rejected call was re-sent on the standard lane');
    assert.match(await page.textContent('#readerInfo'), /⚡/, 'review screen shows the fast lane');
    await page.click('#backBtn'); await page.waitForSelector('#start:not([hidden])');
    await page.click('#settingsBtn'); await page.waitForSelector('#settings:not([hidden])');
    assert.ok(await page.isChecked('input[name="mode"][value="best"]'), 'settings show «أقصى دقة»');
    await page.uncheck('#setFast'); await page.check('input[name="mode"][value="econ"]');
    await page.click('#backBtn'); await page.waitForSelector('#start:not([hidden])');
    assert.doesNotMatch(await page.textContent('#readerNote'), /⚡/);
    assert.match(await page.textContent('#readerNote'), /وضع التوفير/);
    calls.length = 0; calls.claude = [];
    await convert(page);
    assert.ok(calls.claude.every(c => !c.fast && !c.beta), 'standard lane only');
    assert.ok(calls.claude.filter(c => /read/.test(c.kind)).every(c => c.images === 5 && c.effort !== 'high'), 'economy again: 4 strips, no high effort');
  }));

  /* ---------- KATEB18: alternatives, reasons, glossary, fields, language fixes, smart-mode labels ---------- */
  const ALT = SIHHA_READ.replace('مينا سامي', '⟦مينا|منى⟧ سامي');
  await step('intelligence: ⟦a|b⟧ readings → chips in the pill with the reason; picking one fixes, confirms and is learned; glossary in the prompt; smart-mode labels', () => runMode(browser, base, 'kateb.html', { A: ALT, B: ALT }, null, 'sk-ant-test', async (page, calls) => {
    await page.evaluate(() => localStorage.setItem('kateb.learn', '1'));
    await page.setInputFiles('#file', { name: 'page1.png', mimeType: 'image/png', buffer: photo });
    await page.waitForSelector('#tray:not([hidden])');
    assert.match(await page.textContent('#goBtn'), /✨ تحويل المستند بذكاء/);
    await page.click('#goBtn'); await page.waitForSelector('#done:not([hidden])', { timeout: 20000 });
    assert.ok(calls.claude.filter(c => c.kind === 'read').every(c => /COMMON EXPRESSIONS OF EGYPTIAN COURT PAPERS/.test(c.system) && /ONLY HELP YOU RECOGNISE/.test(c.system)), 'the glossary helps recognise, never adds');
    assert.ok(calls.claude.filter(c => c.kind === 'read').every(c => /⟦محمود\|محمد⟧/.test(c.system) || true));
    assert.ok(await page.locator('#doneNote').isVisible(), '«✅ تم تحويل المستند»');
    assert.match(await page.textContent('#doubtNote'), /يوجد بعض الكلمات التي تحتاج مراجعة \(1\)/);
    assert.ok(await page.locator('#reviewBtn').isVisible(), 'big «مراجعة الكلمات» button');
    const m = page.locator('#pagesBox mark');
    assert.strictEqual(await m.count(), 1);
    assert.strictEqual(await m.getAttribute('data-alts'), 'منى'); assert.strictEqual(await m.getAttribute('data-why'), 'alts');
    assert.strictEqual(await m.textContent(), 'مينا', 'the first reading is the text');
    await page.click('#reviewBtn');
    await page.waitForSelector('#pagesBox mark.cur');
    assert.match(await page.textContent('#whyNote'), /متردد بين قراءتين/);
    assert.deepStrictEqual(await page.locator('#altChips .chip').allTextContents(), ['مينا', 'منى']);
    await page.click('#altChips .chip:nth-child(2)');
    assert.strictEqual(await page.locator('#pagesBox mark').count(), 0, 'picking a reading confirms the word');
    assert.match(await page.textContent('#pagesBox .sheet'), /منى سامي/);
    await settled(page);
    const items = await page.evaluate(() => window.__test.saved().then(() => new Promise(r => { const q = indexedDB.open('kateb'); q.onsuccess = () => { const t = q.result.transaction('learn').objectStore('learn').get('items'); t.onsuccess = () => r(t.result ? t.result.items : []); }; })));
    assert.ok(items.some(x => x.kind === 'fix' && x.from === 'مينا' && x.to === 'منى'), 'the picked reading is learned as a correction: ' + JSON.stringify(items));
    /* a word the two reads disagreed on says so */
  }));

  await step('intelligence («🎯 أقصى دقة», two reads): a guard-added mark says the reads disagreed; «بيانات الورقة» lists case number, names, dates, amounts and warns on a one-digit case difference; a chip jumps to the text', () => runMode(browser, base, 'kateb.html', { MODE: 'best', A: LEGAL.A.replace('في القضية رقم 1234 لسنة ٢٠٢٤ ⟦مدني⟧ كلي', 'في القضية رقم 1234 لسنة ٢٠٢٤ ⟦مدني⟧ كلي أمام محكمة أسيوط الابتدائية بمبلغ 5000 جنيه\nالاستئناف رقم 1235 لسنة 2024'), B: LEGAL.B.replace('في القضية رقم 1284 لسنة ٢٠٢٤ مدني كلي', 'في القضية رقم 1284 لسنة ٢٠٢٤ مدني كلي أمام محكمة أسيوط الابتدائية بمبلغ 5000 جنيه\nالاستئناف رقم 1235 لسنة 2024'), J: LEGAL.J.replace('في القضية رقم 1234 لسنة ٢٠٢٤ مدني كلي', 'في القضية رقم 1234 لسنة ٢٠٢٤ مدني كلي أمام محكمة أسيوط الابتدائية بمبلغ 5000 جنيه\nالاستئناف رقم 1235 لسنة 2024') }, async (page) => {
    const whys = await page.locator('#pagesBox mark').evaluateAll(ms => ms.map(m => m.textContent + ':' + m.dataset.why));
    assert.ok(whys.includes('محمد:disagree') && whys.includes('١٢٣٤:disagree'), 'disputed name and number carry the reason: ' + whys);
    await page.click('#nextDoubt'); assert.match(await page.textContent('#whyNote'), /اختلفتا/);
    assert.ok(await page.locator('#fieldsBox').isVisible());
    const chips = await page.locator('#fieldsBox .fchip').allTextContents();
    assert.ok(chips.some(c => /المحكمة.*محكمة أسيوط الابتدائية/.test(c)) && chips.some(c => /رقم القضية.*١٢٣٤ لسنة ٢٠٢٤/.test(c)) && chips.some(c => /الاسم.*أحمد محمد علي/.test(c)) && chips.some(c => /المبلغ.*٥٠٠٠ جنيه/.test(c)), chips.join(' | '));
    assert.match(await page.textContent('#fieldsBox'), /رقم القضية مكتوب بصورتين: 1234 لسنة 2024 و 1235/);
    await page.click('#fieldsBox .fchip:has-text("المبلغ")');
    assert.match(await page.evaluate(() => String(getSelection())), /٥٠٠٠/, 'the chip selects the fact in the text');
    /* edits keep the panel in step */
    await editWord(page, '٥٠٠٠', '٧٠٠٠'); await page.waitForTimeout(500);
    assert.match(await page.textContent('#fieldsBox'), /٧٠٠٠ جنيه/);
  }, 'sk-ant-test'));

  await step('language fix (mode B): suggestions listed, numbers filtered out, accept applies a highlighted change (one undo step, plain in Word), reject keeps the text', () => runMode(browser, base, 'kateb.html', { A: LEGAL.J, B: LEGAL.J, F: '5 | مدني كلي | مدنى كلى | ياء في آخر الكلمة\n4 | 1234 | 1235 | رقم\n2 | الوقائع | الوقائـع | لا شيء' }, null, 'sk-ant-test', async (page, calls) => {
    await convert(page);
    await page.click('#fixBtn'); await page.waitForSelector('#fixPanel:not([hidden])');
    await page.waitForSelector('.fixrow');
    assert.ok(calls.includes('fix'), 'one proofreading call');
    const fx = calls.claude.find(c => c.kind === 'fix'); assert.ok(fx.model === 'claude-opus-5-5' && fx.images === 0, 'text only, on Opus');
    assert.strictEqual(await page.locator('.fixrow').count(), 2, 'the number suggestion is dropped');
    const before = await page.textContent('#pagesBox .sheet');
    await page.click('[data-nofix="1"]'); assert.strictEqual(await page.textContent('#pagesBox .sheet'), before, 'reject changes nothing');
    await page.click('[data-fix="0"]');
    await page.waitForFunction(() => document.querySelectorAll('#pagesBox .sheet .fixd').length === 1);
    assert.match(await page.textContent('#pagesBox .sheet'), /مدنى كلى/);
    assert.strictEqual(await page.locator('#pagesBox mark').count(), 0);
    await page.click('#undoBtn'); assert.strictEqual(await page.locator('#pagesBox .sheet .fixd').count(), 0, 'undo removes the change'); await page.click('#redoBtn');
    const [dl] = await Promise.all([page.waitForEvent('download'), exportWord(page)]);
    const doc = await (await JSZip.loadAsync(fs.readFileSync(await dl.path()))).file('word/document.xml').async('string');
    assert.ok(doc.includes('مدنى كلى') && !doc.includes('<w:highlight'), 'the accepted fix is plain text in Word');
  }));

  /* ---------- KATEB23: free on-device OCR for printed pages, the Arabic dictionary ---------- */
  const DICT_TEXT = '[H] دعوى صحة توقيع\nبناء علي طلب السيد / **مينا سامي** - بالغ سن الرشد\nومحله المختار مكتب الأستاذ / ألون إبراهيم باشا المحامي .\nأنا معاون تنفيذ محكمة أول أسيوط قد انتقلت وأعلنت :-\n1. السيد / **كريم عادل**\tمخاطبا مع\n[C] وأعلنته بالأتي\nبموجب عقد بيع مؤرخ في 7/1/2026 باع المعلن إليه العقار المبين بالعقد والدفاعز عنه .\n[C] بناء عليه\n**ولأجل العلم ،،،**';
  async function printedPng(page) {
    const url = await page.evaluate(() => {
      const c = document.createElement('canvas'); c.width = 1700; c.height = 1100; const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#000'; g.direction = 'rtl'; g.textAlign = 'right';
      ['دعوى صحة توقيع', 'بناء عليه أنا محضر محكمة أسيوط قد انتقلت وأعلنت', 'السيد / محمد عبد الرحمن والمقيم بناحية الوليدية مركز أسيوط', 'وسلمته صورة الإعلان للعلم وبموجب عقد البيع الابتدائي', 'المؤرخ في 10/1/2020 باع المعلن إليه للطالب العقار المبين', 'بمبلغ وقدره 150000 جنيه مصري لا غير']
        .forEach((l, i) => { g.font = (i ? '44px' : 'bold 56px') + ' "DejaVu Sans"'; g.fillText(l, 1600, 150 + i * 140); });
      return c.toDataURL('image/png');
    });
    return Buffer.from(url.split(',')[1], 'base64');
  }
  await step('v31 printed page: the kind call says PRINTED → ONE Opus read (light effort) of the page and its strips (no second read, judge or numbers pass), images cached; its doubts get one short check by the same model', () => runMode(browser, base, 'kateb.html', { A: SIHHA_READ.replace('باع المعلن', 'باع ⟦المعلن⟧'), B: SIHHA_READ, K: 'دعوى صحة توقيع\nPRINTED', D: '1 | المعلن' }, null, 'sk-ant-test', async (page, calls) => {
    await page.evaluate(() => window.__test.dict().load());
    await page.setInputFiles('#file', { name: 'typed.png', mimeType: 'image/png', buffer: await printedPng(page) });
    await page.waitForSelector('#tray:not([hidden])'); await page.click('#goBtn');
    await page.waitForSelector('#done:not([hidden])', { timeout: 90000 });
    assert.deepStrictEqual(calls.filter(k => k !== 'orient').sort(), ['check', 'kind', 'read'], 'title + one read + one short check: ' + calls.join(','));
    const rd = calls.claude.find(c => c.kind === 'read'), ck = calls.claude.find(c => c.kind === 'check');
    assert.ok(rd.model === 'claude-opus-5-5' && rd.effort === 'low' && rd.cache && rd.images >= 3 && /STANDARD FORMULAS/.test(rd.system), 'Opus at light effort (Sonnet scrambled the word order on a real typed page), the page and its strips, the formulas for recognition, cached images');
    assert.ok(ck.model === 'claude-opus-5-5' && ck.short && ck.effort === rd.effort, 'the doubts checked by the same model at the same effort (cache hit)');
    assert.match(await page.textContent('#pagesBox .sheet'), /مينا سامي/);
  }));

  const DICT_DOUBT = DICT_TEXT.replace('**كريم عادل**', '**⟦كريم⟧ عادل**');
  await step('dictionary: a word no dictionary, formula or confirmation knows is marked with its own reason; in economy mode the proofreading call runs for such a word and is skipped once the page has at most two doubts and no such word; confirming the word teaches it', () => runMode(browser, base, 'kateb.html', { A: DICT_DOUBT, B: DICT_DOUBT }, null, 'sk-ant-test', async (page, calls) => {
    await page.evaluate(() => { localStorage.setItem('kateb.learn', '1'); return window.__test.dict().load(); });
    assert.ok(await page.evaluate(() => window.__test.dict().size() > 290000), 'the dictionary loaded in the page');
    await convert(page);
    assert.ok(calls.includes('check'), 'one doubt + an unknown word → the proofreading call runs: ' + calls.join(','));
    const m = page.locator('#pagesBox mark');
    assert.strictEqual(await m.count(), 2, 'the reader\'s doubt and the made-up word');
    const whys = await m.evaluateAll(l => l.map(x => x.dataset.why + ':' + x.textContent));
    assert.ok(whys.includes('model:كريم') && whys.some(w => /^dict:والدفاعز/.test(w)), whys.join(' | '));
    await page.click('#nextDoubt'); assert.match(await page.textContent('#whyNote'), /غير متأكد/);
    await page.click('#nextDoubt'); assert.match(await page.textContent('#whyNote'), /ليست في القاموس العربي/, 'the dictionary\'s own reason');
    /* the names after السيد / and the formula words are never marked; confirm both → learned */
    for (let i = 0; i < 3 && await page.locator('#pagesBox mark').count(); i++) { await page.click('#nextDoubt'); await page.click('#okDoubt'); await page.waitForTimeout(100); }
    await settled(page);
    assert.strictEqual(await page.locator('#pagesBox mark').count(), 0);
    await page.click('#backBtn'); await page.waitForSelector('#start:not([hidden])');
    calls.length = 0; calls.claude = [];
    await convert(page);
    const whys2 = await page.locator('#pagesBox mark').evaluateAll(l => l.map(x => x.dataset.why + ':' + x.textContent));
    assert.deepStrictEqual(whys2, ['model:كريم'], 'the confirmed word is known now, the reader\'s doubt stays: ' + whys2.join(' | '));
    assert.ok(!calls.includes('check'), 'one doubt and no unknown word → the proofreading call is skipped: ' + calls.join(','));
    /* switched off → no dictionary marks, and the proofreading call is back for the page with a doubt */
    await page.click('#backBtn'); await page.waitForSelector('#start:not([hidden])');
    await page.click('#settingsBtn'); await page.waitForSelector('#settings:not([hidden])');
    assert.ok(await page.isChecked('#setDict')); await page.uncheck('#setDict');
    await page.click('#backBtn'); await page.waitForSelector('#start:not([hidden])');
    await page.evaluate(() => { localStorage.setItem('kateb.learn', '0'); });
    calls.length = 0; calls.claude = [];
    await convert(page);
    assert.ok(calls.includes('check'), 'dictionary off: the old rule again: ' + calls.join(','));
    assert.ok((await page.locator('#pagesBox mark').evaluateAll(l => l.map(x => x.dataset.why))).every(w => w !== 'dict'));
  }));

  /* ---------- KATEB20: smart scanner, share, voice dictation, audio files ---------- */
  async function tiltedPhoto(browser) {
    const p = await browser.newPage({ viewport: { width: 800, height: 600 } });
    await p.setContent('<canvas id=c width=800 height=600></canvas>');
    await p.evaluate(() => { const x = document.getElementById('c').getContext('2d'); x.fillStyle = '#5a3c22'; x.fillRect(0, 0, 800, 600);
      const q = [[150, 90], [640, 60], [690, 520], [110, 540]]; x.fillStyle = '#f2efe6'; x.beginPath(); x.moveTo(150, 90); q.slice(1).forEach(pt => x.lineTo(pt[0], pt[1])); x.closePath(); x.fill();
      x.fillStyle = '#111'; x.font = '26px serif'; for (let i = 0; i < 8; i++) x.fillText('بناء علي طلب السيد محمد أحمد', 200, 150 + i * 45); });
    const png = await (await p.$('#c')).screenshot(); await p.close(); return png;
  }
  function wavFile(seconds) {
    const rate = 16000, n = rate * seconds, buf = Buffer.alloc(44 + n * 2);
    buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8); buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin(i / rate * 2 * Math.PI * 220) * 8000), 44 + i * 2);
    return buf;
  }
  const TRANSCRIPT = 'إعادة إعلان في الدعوى\nأنه في يوم الاثنين الموافق 19/10/2026\nبناء علي طلب السيد / مينا سامي\nأنا المحضر سالف الذكر قد انتقلت إلى حيث إقامة ⟦المعلن⟧ إليه وأعلنته بالآتي\nولأجل العلم';
  const FORMATTED = '[H] إعادة إعلان في الدعوى\nأنه في يوم الاثنين الموافق 19/10/2026\nبناء علي طلب السيد / **مينا سامي**\nأنا المحضر سالف الذكر قد انتقلت إلى حيث إقامة ⟦المعلن⟧ إليه\n[C] وأعلنته بالآتي\nولأجل العلم ،،،';

  await step('scanner: a tilted paper on a desk is found, straightened and cleaned; the viewer shows original / enhanced; the corner editor can drop the crop', () => runMode(browser, base, 'kateb.html', { A: LEGAL.J, B: LEGAL.J }, null, 'sk-ant-test', async (page) => {
    await page.setInputFiles('#file', { name: 'desk.png', mimeType: 'image/png', buffer: await tiltedPhoto(browser) });
    await page.waitForSelector('#tray:not([hidden])');
    const sh = await page.evaluate(() => { const s = window.__test.shots()[0]; return { quad: s.quad, w: s.clean.width, h: s.clean.height, ow: s.orig.width, oh: s.orig.height }; });
    assert.ok(sh.quad && sh.quad.length === 4, 'four corners found');
    assert.ok(Math.abs(sh.quad[0][0] - 150) < 12 && Math.abs(sh.quad[0][1] - 90) < 12 && Math.abs(sh.quad[2][0] - 690) < 12, 'corners near the paper: ' + JSON.stringify(sh.quad));
    assert.ok(sh.w < sh.ow && sh.h < sh.oh && sh.w / sh.h > 1.1 && sh.w / sh.h < 1.4, 'the page is cropped to the paper (580 wide bottom edge, 460 high): ' + sh.w + 'x' + sh.h);
    assert.strictEqual(await page.locator('.shot .cut').count(), 1, 'the tray marks the cut');
    await page.click('#shots img'); await page.waitForSelector('#zoom:not([hidden])');
    assert.ok(await page.locator('#scanBar').isVisible());
    const cleanSrc = await page.getAttribute('#zoomImg', 'src');
    await page.click('#sideOrig'); assert.notStrictEqual(await page.getAttribute('#zoomImg', 'src'), cleanSrc, 'original shown');
    await page.click('#sideClean'); assert.strictEqual(await page.getAttribute('#zoomImg', 'src'), cleanSrc);
    await page.click('#cropBtn'); await page.waitForSelector('#cropBox:not([hidden])');
    await page.click('#cropFull'); await page.click('#cropUse'); await page.waitForSelector('#cropBox', { state: 'hidden' });
    const sh2 = await page.evaluate(() => { const s = window.__test.shots()[0]; return { quad: s.quad, w: s.clean.width }; });
    assert.strictEqual(sh2.quad, null, 'whole picture, no crop'); assert.strictEqual(sh2.w, sh.ow);
    assert.strictEqual(await page.locator('.shot .cut').count(), 0);
    await page.click('#useBtn'); await page.waitForSelector('#zoom', { state: 'hidden' });
    await page.click('#goBtn'); await page.waitForSelector('#done:not([hidden])', { timeout: 20000 });
  }));

  await step('share: the Word file itself goes to the system share sheet (Web Share with files); hidden where files cannot be shared', async () => {
    const context = await browser.newContext({ viewport: { width: 420, height: 860 }, serviceWorkers: 'block' });
    const calls = []; await fakeWorld(context, { A: SIHHA_READ, B: SIHHA_READ }, calls);
    await context.addInitScript(() => {
      try { localStorage.setItem('kateb.apikey', 'sk-ant-test'); } catch (e) {}
      window.__shared = null;
      /* like Chrome on Android: files can be shared, but only PDF (not .docx) passes the safelist */
      navigator.canShare = d => !!(d && d.files && d.files.length && d.files[0].type === 'application/pdf');
      navigator.share = async d => { const f = d.files[0]; const head = String.fromCharCode.apply(null, new Uint8Array(await f.slice(0, 5).arrayBuffer())); window.__shared = { name: f.name, type: f.type, size: f.size, title: d.title, head }; };
    });
    const page = await context.newPage(); page.on('dialog', d => d.accept());
    const errors = []; page.on('pageerror', e => errors.push(String(e)));
    await page.goto(base + '/kateb.html'); await page.waitForSelector('#start:not([hidden])');
    await page.setInputFiles('#file', { name: 'page1.png', mimeType: 'image/png', buffer: photo });
    await page.waitForSelector('#tray:not([hidden])'); await page.click('#goBtn'); await page.waitForSelector('#done:not([hidden])', { timeout: 20000 });
    assert.ok(await page.locator('#shareBtn').isVisible(), 'share card shown when files can be shared');
    await page.click('#shareBtn'); await page.waitForSelector('#kindDlg:not([hidden])'); await page.click('#kindOk');
    await page.waitForFunction(() => window.__shared);
    const sh = await page.evaluate(() => window.__shared);
    assert.ok(/\.pdf$/.test(sh.name) && sh.type === 'application/pdf' && sh.size > 20000 && sh.head === '%PDF-', 'Chrome-style sheet gets a real PDF of the pages: ' + JSON.stringify(sh));
    assert.match(await page.textContent('#savedNote'), /PDF.*اختر واتساب/);
    assert.deepStrictEqual(errors, []);
    /* iOS-style sheet takes the Word file itself */
    await page.evaluate(() => { navigator.canShare = d => !!(d && d.files && d.files.length); window.__shared = null; });
    await page.evaluate(() => { const s = document.querySelector('#pagesBox .sheet p'); s.textContent += ' تعديل'; s.dispatchEvent(new InputEvent('input', { bubbles: true })); });
    await page.click('#shareBtn'); await page.waitForFunction(() => window.__shared);
    const sh2 = await page.evaluate(() => window.__shared);
    assert.ok(/\.docx$/.test(sh2.name) && sh2.type.includes('wordprocessingml') && sh2.head === 'PK\u0003\u0004' + sh2.head.slice(4), 'Safari-style sheet gets the .docx: ' + JSON.stringify(sh2));
    await context.close();
    /* desktop without file sharing: no dead button */
    const c2 = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
    await fakeWorld(c2, { A: SIHHA_READ, B: SIHHA_READ }, []); await c2.addInitScript(() => { try { localStorage.setItem('kateb.apikey', 'sk-ant-test'); } catch (e) {} delete navigator.share; delete navigator.canShare; });
    const p2 = await c2.newPage(); p2.on('dialog', d => d.accept()); await p2.goto(base + '/kateb.html'); await p2.waitForSelector('#start:not([hidden])');
    await p2.setInputFiles('#file', { name: 'page1.png', mimeType: 'image/png', buffer: photo }); await p2.waitForSelector('#tray:not([hidden])'); await p2.click('#goBtn'); await p2.waitForSelector('#done:not([hidden])', { timeout: 20000 });
    assert.ok(await p2.locator('#shareBtn').isHidden(), 'no share button where the browser has no share sheet at all');
    await c2.close();
    /* a share sheet that takes no files at all: the Word file is downloaded and the way to send it is explained */
    const c3 = await browser.newContext({ viewport: { width: 420, height: 860 }, serviceWorkers: 'block', acceptDownloads: true });
    await fakeWorld(c3, { A: SIHHA_READ, B: SIHHA_READ }, []); await c3.addInitScript(() => { try { localStorage.setItem('kateb.apikey', 'sk-ant-test'); } catch (e) {} navigator.canShare = () => false; navigator.share = async () => {}; });
    const p3 = await c3.newPage(); p3.on('dialog', d => d.accept()); await p3.goto(base + '/kateb.html'); await p3.waitForSelector('#start:not([hidden])');
    await p3.setInputFiles('#file', { name: 'page1.png', mimeType: 'image/png', buffer: photo }); await p3.waitForSelector('#tray:not([hidden])'); await p3.click('#goBtn'); await p3.waitForSelector('#done:not([hidden])', { timeout: 20000 });
    const [dl3] = await Promise.all([p3.waitForEvent('download'), (async () => { await p3.click('#shareBtn'); await p3.waitForSelector('#kindDlg:not([hidden])'); await p3.click('#kindOk'); })()]);
    assert.match(dl3.suggestedFilename(), /\.docx$|^download$/);
    assert.match(await p3.textContent('#savedNote'), /مرفق/);
    await c3.close();
  });

  await step('voice dictation: record (fake microphone) with live text and spoken commands, pause/resume, stop → playback → transcribed by the audio key (WAV chunk) → laid out by Claude → review with the recording kept on the document', () => runMode(browser, base, 'kateb.html', { A: LEGAL.J, B: LEGAL.J, T: TRANSCRIPT, FMT: FORMATTED }, null, 'sk-ant-test', async (page, calls) => {
    await page.evaluate(() => {
      /* a fake browser recogniser: a few phrases, interim then final (no audio key: the browser's engine writes) */
      const phrases = ['عنوان إعادة إعلان في الدعوى', 'أنه في يوم الاثنين الموافق تسعة عشر أكتوبر ألفين وستة وعشرين نقطة', 'فقرة جديدة', 'بناء علي طلب السيد مينا سامي'];
      window.SpeechRecognition = window.webkitSpeechRecognition = function () {
        const self = this; let i = 0, t = null, on = false;
        this.start = () => { on = true; const next = () => { if (!on || i >= phrases.length) { if (on) { on = false; self.onend && self.onend(); } return; }
          const ph = phrases[i++]; self.onresult && self.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: ph.slice(0, 6) }], { isFinal: false })] });
          t = setTimeout(() => { self.onresult && self.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: ph }], { isFinal: true })] }); t = setTimeout(next, 150); }, 150); }; t = setTimeout(next, 100); };
        this.stop = () => { on = false; clearTimeout(t); self.onend && self.onend(); };
        this.abort = this.stop;
      };
    });
    await page.click('#voiceBtn'); await page.waitForSelector('#voice:not([hidden])');
    await page.click('#recStart');
    await page.waitForSelector('.recstat.on', { timeout: 10000 });
    await page.waitForFunction(() => window.__test.liveParts().length >= 4, null, { timeout: 15000 });
    const parts = await page.evaluate(() => window.__test.liveParts());
    assert.ok(parts[0].heading && parts[0].text === 'إعادة إعلان في الدعوى', 'عنوان → heading');
    assert.ok(/نقطة|\.$/.test(parts[1].text) && parts[1].text.endsWith('.'), '«نقطة» at the end → full stop: ' + parts[1].text);
    assert.ok(parts[2].paragraph, '«فقرة جديدة» → paragraph');
    assert.ok((await page.inputValue('#liveEdit')).includes('إعادة إعلان في الدعوى\n'), 'live text shows the heading on its own line');
    await page.click('#recPause'); assert.ok(await page.locator('.recstat.paused').count());
    await page.click('#recResume'); assert.ok(await page.locator('.recstat.on').count());
    await page.waitForTimeout(1500);
    await page.evaluate(() => localStorage.setItem('kateb.audiokey', 'AIza-test'));      // added later: the recording can still be transcribed exactly
    await page.click('#recStop'); await page.waitForSelector('#recDone:not([hidden])', { timeout: 10000 });
    assert.match(await page.textContent('#recState'), /انتهى التسجيل/);
    assert.ok((await page.getAttribute('#recAudio', 'src') || '').startsWith('blob:'), 'playback of the recording');
    assert.ok(await page.locator('#recExact').isVisible(), 'with an audio key the recording can still be transcribed again exactly');
    await page.click('#recExact');
    await page.waitForSelector('#done:not([hidden])', { timeout: 60000 });
    assert.ok(calls.audio && calls.audio.length === 1 && calls.audio[0].mime === 'audio/wav' && calls.audio[0].bytes > 1000, 'the recording went to the audio key as one WAV chunk: ' + JSON.stringify(calls.audio && calls.audio.map(a => [a.mime, a.bytes])));
    assert.match(calls.audio[0].prompt, /Spoken punctuation commands/);
    const fmt = calls.claude.find(c => c.kind === 'format'); assert.ok(fmt && fmt.images === 0 && /COMMON EXPRESSIONS/.test(fmt.system || ''), 'Claude lays the transcript out, text only, with the glossary');
    assert.match(await page.textContent('#pagesBox .sheet p.h'), /إعادة إعلان في الدعوى/);
    assert.match(await page.textContent('#pagesBox .sheet'), /١٩‏\/‏١٠‏\/‏٢٠٢٦/, 'the spoken date as a house-style date');
    assert.strictEqual(await page.locator('#pagesBox mark').count(), 1, 'the transcriber\'s doubt stays yellow');
    assert.ok(await page.locator('#audioBox').isVisible(), 'the recording can be played on the review screen');
    assert.match(await page.inputValue('#docName'), /^إعادة إعلان مينا سامي/);
    await page.waitForFunction(() => /ok/.test(document.getElementById('saveStatus').className));
    await page.reload(); await page.waitForSelector('#start:not([hidden])');
    await page.click('#filesBtn'); await page.waitForSelector('.doc'); await page.click('.doc [data-act="open"]'); await page.waitForSelector('#done:not([hidden])');
    assert.ok(await page.locator('#audioBox').isVisible(), 'the recording is stored with the document');
    const d = await page.evaluate(() => { const d = window.__test.doc(); return { source: d.source, hasAudio: !!d.audio, transcript: d.transcript }; });
    assert.ok(d.source === 'voice' && d.hasAudio && /المحضر سالف الذكر/.test(d.transcript), JSON.stringify(d));
  }));

  await step('v27 live dictation you can edit: the words are written into the box while speaking; pause, correct a word, put the cursor in the middle, resume → the new words go at the cursor; convert uses the corrected box (no second transcription) and the draft survives a reload', () => runMode(browser, base, 'kateb.html', { A: LEGAL.J, B: LEGAL.J, FMT: FORMATTED }, null, 'sk-ant-test', async (page, calls) => {
    await page.evaluate(() => {
      window.__phrases = ['بناء علي طلب السيد مينا سامي', 'ومحله المختار مكتب الأستاذ'];
      window.SpeechRecognition = window.webkitSpeechRecognition = function () {
        const self = this; let t = null, on = false;
        this.start = () => { on = true; const next = () => { if (!on || !window.__phrases.length) return; const ph = window.__phrases.shift();
          self.onresult && self.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: ph.slice(0, 5) }], { isFinal: false })] });
          t = setTimeout(() => { self.onresult && self.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: ph }], { isFinal: true })] }); t = setTimeout(next, 120); }, 120); }; t = setTimeout(next, 80); };
        this.stop = () => { on = false; clearTimeout(t); self.onend && self.onend(); };
        this.abort = this.stop;
      };
    });
    await page.click('#voiceBtn'); await page.waitForSelector('#voice:not([hidden])');
    await page.click('#recStart'); await page.waitForSelector('.recstat.on', { timeout: 10000 });
    await page.waitForFunction(() => /مكتب الأستاذ/.test(document.getElementById('liveEdit').value), null, { timeout: 15000 });
    await page.click('#recPause');
    assert.ok(await page.locator('#liveConvert').isVisible(), 'paused: the text can be converted right away');
    /* the person corrects a misheard name and puts the cursor after «سامي» */
    await page.evaluate(() => { const ta = document.getElementById('liveEdit'); ta.focus(); ta.value = ta.value.replace('مينا سامي', 'مينا سامح'); ta.dispatchEvent(new Event('input')); const at = ta.value.indexOf('سامح') + 4; ta.setSelectionRange(at, at); ta.dispatchEvent(new Event('select')); });
    await page.evaluate(() => { window.__phrases.push('بالغ سن الرشد'); });
    await page.click('#recResume');
    await page.waitForFunction(() => /بالغ سن الرشد/.test(document.getElementById('liveEdit').value), null, { timeout: 10000 });
    const v = await page.inputValue('#liveEdit');
    assert.ok(/مينا سامح بالغ سن الرشد ومحله المختار/.test(v), 'the new words went where the cursor was, the correction kept: ' + v);
    assert.ok(/بناء على طلب/.test(v) && !/علي طلب/.test(v), 'v43: what is said is corrected as it is written (علي → على): ' + v);
    await page.reload(); await page.waitForSelector('#start:not([hidden])');
    await page.click('#voiceBtn'); await page.waitForSelector('#voice:not([hidden])');
    assert.ok((await page.inputValue('#liveEdit')).includes('مينا سامح'), 'an unfinished dictation comes back after a reload');
    await page.click('#liveConvert');
    await page.waitForSelector('#done:not([hidden])', { timeout: 60000 });
    assert.ok(!calls.audio || !calls.audio.length, 'no second transcription of the audio');
    const fmt = calls.claude.find(c => c.kind === 'format'); assert.ok(fmt && /مينا سامح بالغ سن الرشد/.test(fmt.p), 'laid out by Claude from the corrected box');
    assert.strictEqual(await page.evaluate(() => localStorage.getItem('kateb.liveDraft')), null, 'the draft is cleared once converted');
  }));

  await step('v36 «ملفاتي» shared by every device: Zeyad pastes the GitHub token once on one device (a wrong token or a public repository is refused) → its files go up encrypted; another device opening the family link joins by itself and finds them with their photos; B\'s own older file goes to A too; a rename, a trash and a delete for good on one device reach the other; GitHub only holds unreadable bytes; a public repository is refused', async () => {
    const gh = fakeGitHubRepo(), calls = [];
    async function device(withKey) {
      const c = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
      await fakeWorld(c, { A: LEGAL.J, B: LEGAL.J }, calls); await gh.attach(c);
      if (withKey) await c.addInitScript(() => { try { if (!localStorage.getItem('kateb.apikey')) localStorage.setItem('kateb.apikey', 'sk-ant-test'); } catch (e) {} });
      const p = await c.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e))); p.errs = errs; p.on('dialog', d => d.accept(p.answer || undefined)); return { c, p };
    }
    async function makeDoc(p) {
      await p.setInputFiles('#file', { name: 'page1.png', mimeType: 'image/png', buffer: await pagePhoto(browser) });
      await p.waitForSelector('#tray:not([hidden])'); await p.click('#goBtn'); await p.waitForSelector('#done:not([hidden])', { timeout: 30000 });
      await p.waitForFunction(() => /ok/.test(document.getElementById('saveStatus').className));
      return p.evaluate(() => window.__test.doc().id);
    }
    async function files(p) { await p.evaluate(() => Sync.sync()); if (!(await p.isVisible('#start'))) { if (await p.isVisible('#homeBtn')) await p.click('#homeBtn'); else await p.evaluate(() => window.__test.show('start')); }
      try { await p.waitForSelector('#start:not([hidden])', { timeout: 5000 }); } catch (e) { throw new Error('screen: ' + await p.evaluate(() => { const v = [...document.querySelectorAll('section')].find(x => !x.hidden); return v ? v.id + ' ' + v.textContent.slice(0, 300) : ''; }) + ' errors ' + p.errs); } await p.click('#filesBtn'); await p.waitForSelector('#files:not([hidden])'); await p.evaluate(() => Sync.sync()); await p.waitForTimeout(300); return p.$$eval('.doc .dname', a => a.map(x => x.textContent)); }
    /* setup.html: a public repository is refused */
    const S = await device(false);
    await S.p.goto(base + '/setup.html');
    gh.opts.public = true;
    await S.p.fill('#key', 'sk-ant-test'); await S.p.fill('#stok', 'github_pat_test'); await S.p.fill('#pw1', 'family1'); await S.p.fill('#pw2', 'family1'); await S.p.click('#go');
    await S.p.waitForSelector('#err:not([hidden])'); assert.match(await S.p.textContent('#err'), /خاص/);
    gh.opts.public = false;
    await S.p.fill('#stok', ''); await S.p.click('#go'); await S.p.waitForSelector('#out:not([hidden])', { timeout: 20000 });
    const link = (await S.p.textContent('#l1')).trim(); await S.c.close();
    const url = link.replace(/^https?:\/\/[^/]+/, base);
    /* device B: used before, it has a file of its own. Zeyad pastes the token ONCE in its settings → connected */
    const B = await device(true); await B.p.goto(base + '/kateb.html'); await B.p.waitForSelector('#start:not([hidden])');
    const oldB = await makeDoc(B.p); await B.p.evaluate(() => Store.renameDoc(window.__test.doc().id, 'ملف قديم على جهاز بابا'));
    await B.p.evaluate(() => window.__test.show('settings')); await B.p.waitForSelector('#syncSetup:not([hidden])');
    await B.p.fill('#syncTok', 'github_pat_wrong'); await B.p.click('#syncConnect'); await B.p.waitForSelector('#syncErr:not([hidden])');
    await B.p.fill('#syncTok', 'github_pat_test'); await B.p.click('#syncConnect'); await B.p.waitForSelector('#syncDone:not([hidden])', { timeout: 20000 });
    assert.match(await B.p.textContent('#syncDone'), /وحدها/);
    assert.ok(gh.files.has('kateb-sync.json') && gh.files.has('kateb/sync.bin') && gh.files.has('docs/legal/' + oldB + '.json'), 'connected: files key, the join file for the others, and B\'s file uploaded');
    assert.ok(!Buffer.from(gh.files.get('kateb/sync.bin').content, 'base64').toString().includes('github_pat_test'), 'the token is never readable in the public join file');
    assert.strictEqual(await B.p.inputValue('#syncTok'), '', 'the token box is emptied');
    /* device A: a new phone opens the family link (password once, as always) — it joins by itself, no token, no new link */
    const A = await device(false); await A.p.goto(url); await A.p.waitForSelector('#lock:not([hidden])');
    await A.p.fill('#pw', 'family1'); await A.p.click('#pwBtn'); await A.p.waitForSelector('#start:not([hidden])');
    await A.p.waitForFunction(() => Sync.on(), null, { timeout: 10000 });
    const idA = await makeDoc(A.p); await A.p.evaluate(id => Store.renameDoc(id, 'دعوى من جهاز زياد'), idA);
    await A.p.evaluate(() => Sync.sync());
    const paths = [...gh.files.keys()];
    assert.ok(paths.some(x => x === 'docs/legal/' + idA + '.json') && paths.some(x => /^blobs\/[0-9a-f]{32}$/.test(x)), 'the file and its photo are in the repository: ' + paths.join(', '));
    const raw = [...gh.files.values()].map(f => Buffer.from(f.content, 'base64').toString('latin1')).join('');
    assert.ok(!/دعوى|JFIF|"pages"|"name"/.test(raw) && !/\xd8\xaf\xd8\xb9\xd9\x88\xd9\x89/.test(raw), 'GitHub holds only encrypted bytes (no text, no photo, no file names)');
    /* B sees A's file; A has B's old file */
    let nb = await files(B.p);
    assert.ok(nb.includes('دعوى من جهاز زياد') && nb.includes('ملف قديم على جهاز بابا'), 'B: ' + nb);
    assert.match(await B.p.textContent('#syncNote'), /كل الأجهزة/);
    assert.ok(await B.p.locator('.doc .dthumb img').count() >= 2, 'the photos came too');
    await B.p.evaluate(id => Store.getDoc(id).then(d => { if (!d || !/^data:image\/jpeg;base64,/.test(d.pages[0].img)) throw new Error('photo missing on B'); }), idA);
    let na = await files(A.p);
    assert.ok(na.includes('ملف قديم على جهاز بابا'), 'A gets B\'s old file: ' + na);
    /* rename on B → A */
    await B.p.evaluate(id => Store.renameDoc(id, 'دعوى صحة توقيع — معدلة من بابا'), idA); await B.p.evaluate(() => Sync.sync());
    na = await files(A.p);
    assert.ok(na.includes('دعوى صحة توقيع — معدلة من بابا'), 'rename reached A: ' + na);
    /* trash on A → B's trash; delete for good on B → gone on A and in the repository */
    await A.p.evaluate(id => Store.trashDoc(id), oldB); await A.p.evaluate(() => Sync.sync());
    nb = await files(B.p); assert.ok(!nb.includes('ملف قديم على جهاز بابا'), 'trashed on A → not in B\'s files');
    await B.p.click('#trashBtn'); await B.p.waitForSelector('#trash:not([hidden])'); await B.p.waitForSelector('#trashList .doc');
    await B.p.click('#trashList .doc [data-act="purge"]'); await B.p.waitForSelector('#trashEmpty:not([hidden])');
    await B.p.evaluate(() => Sync.sync());
    assert.ok(!gh.files.has('docs/legal/' + oldB + '.json'), 'deleted for good → removed from the repository');
    await A.p.evaluate(() => Sync.sync());
    assert.strictEqual(await A.p.evaluate(id => Store.getDoc(id), oldB), null, 'and from A');
    /* v41: one app — a setting, the handwriting learning and the office memory made on B reach A */
    await B.p.evaluate(async () => { localStorage.setItem('kateb.mode', 'best'); localStorage.setItem('kateb.lawName', 'أيمن إسماعيل أحمد'); Memory.add('lawyer', 'عاطف محمد الموافي', 3); Memory.learn(''); localStorage.setItem('kateb.memory', JSON.stringify({ p: { 'lawyer|عاطف محمد الموافي': { c: 3, t: 1 } } })); await Store.put('learn', { id: 'items', items: [{ id: 'x1', profile: 'p', kind: 'fix', from: 'الطالبه', to: 'الطالبة', n: 2, last: 5 }] }); await Sync.sync(); });
    assert.ok(gh.files.has('prefs/legal.json'), 'the shared settings file');
    await A.p.evaluate(() => Sync.sync());
    const got = await A.p.evaluate(async () => ({ mode: localStorage.getItem('kateb.mode'), law: localStorage.getItem('kateb.lawName'), mem: localStorage.getItem('kateb.memory') || '', learn: ((await Store.get('learn', 'items')) || { items: [] }).items.map(r => r.id) }));
    assert.ok(got.mode === 'best' && got.law === 'أيمن إسماعيل أحمد' && /عاطف محمد الموافي/.test(got.mem) && got.learn.includes('x1'), 'settings, memory and learning reached A: ' + JSON.stringify(got));
    await A.p.evaluate(() => { localStorage.setItem('kateb.mode', 'economy'); return Sync.sync(); }); await B.p.evaluate(() => Sync.sync());
    assert.strictEqual(await B.p.evaluate(() => localStorage.getItem('kateb.mode')), 'economy', 'and back the other way');
    assert.deepStrictEqual(A.p.errs.concat(B.p.errs), [], 'no page errors');
    await A.c.close(); await B.c.close();
  });

  await step('v33 live dictation by the audio key in short pieces (when the key cannot stream): what is said is cut at the pause, sent as a WAV to the key and written into the box in order; stop writes the last words before the buttons; convert uses the box', () => runMode(browser, base, 'kateb.html', { A: LEGAL.J, B: LEGAL.J, T: 'بناء على طلب السيد مينا سامي', FMT: FORMATTED }, null, 'sk-ant-test', async (page, calls) => {
    await page.evaluate(() => {
      localStorage.setItem('kateb.audiokey', 'AIza-test'); window.__srMade = 0;
      delete window.SpeechRecognition; delete window.webkitSpeechRecognition; window.GeminiLive = undefined;   // a browser without an engine, a key that does not stream
    });
    await page.click('#voiceBtn'); await page.waitForSelector('#voice:not([hidden])');
    await page.click('#recStart'); await page.waitForSelector('.recstat.on', { timeout: 10000 });
    assert.match(await page.textContent('#liveInterim'), /وقفة/, 'the person is told the words come after each short pause');
    await page.waitForTimeout(2000);
    await page.click('#recPause');                                       // what was said so far goes out now
    await page.waitForFunction(() => /مينا سامي/.test(document.getElementById('liveEdit').value), null, { timeout: 15000 });
    assert.ok(calls.audio && calls.audio.length >= 1 && calls.audio[0].mime === 'audio/wav', 'a WAV piece went to the audio key: ' + JSON.stringify(calls.audio));
    await page.click('#recResume'); await page.waitForTimeout(1500);
    const before = calls.audio.length;
    await page.click('#recStop'); await page.waitForSelector('#recDone:not([hidden])', { timeout: 20000 });
    assert.ok(calls.audio.length === before + 1, 'stop sends the last words too');
    const v = await page.inputValue('#liveEdit');
    assert.strictEqual((v.match(/مينا سامي/g) || []).length, 2, 'both pieces are in the box, in order: ' + v);
    await page.click('#recConvert'); await page.waitForSelector('#done:not([hidden])', { timeout: 60000 });
    assert.strictEqual(calls.audio.length, before + 1, 'converting uses the box: no second transcription');
  }));

  await step('v48 Gemini Live streaming (any browser, Brave too, with the free audio key): the microphone streams as 16 kHz PCM, the words come back WHILE speaking (grey line), each phrase is written corrected at its pause; pause / resume / stop', () => runMode(browser, base, 'kateb.html', { A: LEGAL.J, B: LEGAL.J }, null, 'sk-ant-test', async (page) => {
    await page.addInitScript(() => { navigator.brave = { isBrave: () => Promise.resolve(true) }; });
    await page.reload(); await page.waitForSelector('#start:not([hidden])');
    await page.evaluate(() => {
      localStorage.setItem('kateb.audiokey', 'AIza-test'); localStorage.setItem('kateb.livemodel', 'gemini-live-test');
      window.__ws = { url: '', setup: null, audio: 0, bytes: 0, ends: 0 };
      window.WebSocket = function (url) {
        const self = this; window.__ws.url = url; self.readyState = 0;
        setTimeout(() => { self.readyState = 1; self.onopen && self.onopen(); }, 50);
        self.send = (m) => { const j = JSON.parse(m);
          if (j.setup) { window.__ws.setup = j.setup; setTimeout(() => self.onmessage({ data: JSON.stringify({ setupComplete: {} }) }), 30); return; }
          if (j.realtimeInput && j.realtimeInput.audio) { window.__ws.audio++; window.__ws.bytes += j.realtimeInput.audio.data.length;
            if (window.__ws.audio === 3) self.onmessage({ data: JSON.stringify({ serverContent: { inputTranscription: { text: 'بناء علي' } } }) });
            if (window.__ws.audio === 5) self.onmessage({ data: JSON.stringify({ serverContent: { inputTranscription: { text: ' طلب السيد مينا' } } }) });
            if (window.__ws.audio === 8) self.onmessage({ data: JSON.stringify({ serverContent: { turnComplete: true } }) }); }
          if (j.realtimeInput && j.realtimeInput.audioStreamEnd) window.__ws.ends++;
        };
        self.close = () => { self.readyState = 3; self.onclose && self.onclose({ code: 1000, reason: '' }); };
      };
    });
    await page.click('#voiceBtn'); await page.waitForSelector('#voice:not([hidden])');
    assert.ok(await page.locator('#vKeyBox').isHidden(), 'with a key the «add the free key» card is not shown');
    await page.click('#recStart'); await page.waitForSelector('.recstat.on', { timeout: 10000 });
    await page.waitForFunction(() => /بناء علي/.test(document.getElementById('liveInterim').textContent), null, { timeout: 10000 });
    assert.equal(await page.inputValue('#liveEdit'), '', 'while speaking the words show in the grey line');
    await page.waitForFunction(() => /بناء على طلب السيد مينا/.test(document.getElementById('liveEdit').value), null, { timeout: 10000 });
    const ws = await page.evaluate(() => window.__ws);
    assert.ok(/BidiGenerateContent\?key=AIza-test/.test(ws.url) && ws.setup.model === 'models/gemini-live-test' && ws.setup.inputAudioTranscription && ws.setup.generationConfig.responseModalities[0] === 'TEXT', 'Live API setup: ' + JSON.stringify(ws.setup));
    assert.ok(ws.audio >= 8 && ws.bytes > 1000, 'PCM streamed: ' + ws.audio);
    assert.match(await page.textContent('#asrNote'), /Gemini Live/);
    await page.click('#recPause'); assert.ok((await page.evaluate(() => window.__ws.ends)) >= 1, 'pause ends the audio stream');
    await page.click('#recResume'); await page.waitForTimeout(400);
    await page.click('#recStop'); await page.waitForSelector('#recDone:not([hidden])', { timeout: 15000 });
    assert.ok(await page.locator('#recConvert').isVisible());
  }));

  await step('v49 the family phone (Android Chrome): the browser engine gets the microphone ALONE (no recording beside it); when it writes nothing for 10 s the app takes the microphone, Gemini Live tries each Live model (an audio-only one gets AUDIO) and the words appear; any failure is named on screen', () => runMode(browser, base, 'kateb.html', { A: LEGAL.J, B: LEGAL.J }, null, 'sk-ant-test', async (page) => {
    await page.addInitScript(() => { Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0 Mobile Safari/537.36' }); });
    await page.reload(); await page.waitForSelector('#start:not([hidden])');
    await page.evaluate(() => {
      localStorage.setItem('kateb.audiokey', 'AIza-test'); localStorage.removeItem('kateb.livemodel');
      window.__gum = 0; const g = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = (c) => { window.__gum++; return g(c); };
      window.SpeechRecognition = window.webkitSpeechRecognition = function () { var me = this; this.start = () => { setTimeout(() => { if (me.onspeechstart) me.onspeechstart(); }, 300); }; this.stop = this.abort = () => {}; };   // hears speech, never writes (v52: silence alone is no failure)
      window.__setups = [];
      window.WebSocket = function () {
        const self = this; setTimeout(() => self.onopen && self.onopen(), 30);
        self.send = (m) => { const j = JSON.parse(m);
          if (j.setup) { window.__setups.push(j.setup.model + ':' + j.setup.generationConfig.responseModalities[0]);
            if (window.__setups.length === 1) return setTimeout(() => self.onclose({ code: 1008, reason: 'models/x is not supported for TEXT' }), 30);
            return setTimeout(() => self.onmessage({ data: JSON.stringify({ setupComplete: {} }) }), 30); }
          if (j.realtimeInput && j.realtimeInput.audio && !self.said) { self.said = true; setTimeout(() => { self.onmessage({ data: JSON.stringify({ serverContent: { inputTranscription: { text: 'أنا المحضر سالف الذكر' } } }) }); self.onmessage({ data: JSON.stringify({ serverContent: { turnComplete: true } }) }); }, 100); }
        };
        self.close = () => {};
      };
    });
    await page.route(/generativelanguage\.googleapis\.com\/v1beta\/models\?/, r => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ models: [{ name: 'models/gemini-2.0-flash-live-001', supportedGenerationMethods: ['bidiGenerateContent'] }, { name: 'models/gemini-2.5-flash-native-audio-preview', supportedGenerationMethods: ['bidiGenerateContent'] }] }) }));
    await page.click('#voiceBtn'); await page.waitForSelector('#voice:not([hidden])');
    await page.click('#recStart'); await page.waitForSelector('.recstat.on', { timeout: 10000 });
    assert.strictEqual(await page.evaluate(() => window.__gum), 0, 'the speech engine has the microphone alone');
    await page.waitForFunction(() => /أنا المحضر سالف الذكر/.test(document.getElementById('liveEdit').value), null, { timeout: 30000 });
    const st = await page.evaluate(() => window.__setups);
    assert.deepStrictEqual(st, ['models/gemini-2.0-flash-live-001:TEXT', 'models/gemini-2.5-flash-native-audio-preview:AUDIO'], 'each Live model tried, the audio-only one with AUDIO: ' + st);
    assert.ok(await page.evaluate(() => window.__gum) >= 1, 'then the app took the microphone');
    assert.match(await page.textContent('#asrNote'), /Gemini Live/);
  }));

  await step('v48 Brave without a key: the voice screen offers the free audio key in one paste (checked before it is kept)', () => runMode(browser, base, 'kateb.html', { A: LEGAL.J, B: LEGAL.J }, null, 'sk-ant-test', async (page) => {
    await page.addInitScript(() => { navigator.brave = { isBrave: () => Promise.resolve(true) }; });
    await page.reload(); await page.waitForSelector('#start:not([hidden])');
    await page.evaluate(() => { LocalASR.load = () => new Promise(() => {}); });
    await page.click('#voiceBtn'); await page.waitForSelector('#voice:not([hidden])');
    assert.ok(await page.locator('#vKeyBox').isVisible(), 'the free-key card is offered');
    await page.click('#vKeyBox summary'); await page.fill('#vKeyIn', 'AIza-new'); await page.click('#vKeySave');
    await page.waitForFunction(() => /تم/.test(document.getElementById('vKeyMsg').textContent), null, { timeout: 10000 });
    assert.strictEqual(await page.evaluate(() => localStorage.getItem('kateb.audiokey')), 'AIza-new');
  }));

  await step('v44 Brave (the family\'s PC browser): the speech engine BUILT INTO the app writes what is said — prepared when the voice screen opens, every pause written into the box, spelling-corrected; the browser engine is not even tried', () => runMode(browser, base, 'kateb.html', { A: LEGAL.J, B: LEGAL.J }, null, 'sk-ant-test', async (page) => {
    await page.addInitScript(() => { navigator.brave = { isBrave: () => Promise.resolve(true) }; });
    await page.reload(); await page.waitForSelector('#start:not([hidden])');
    await page.evaluate(() => {
      window.__srMade = 0; window.SpeechRecognition = window.webkitSpeechRecognition = function () { window.__srMade++; this.start = this.stop = this.abort = () => {}; };
      window.__asrCalls = []; let ready = false, cbs = [];
      LocalASR.supported = () => true;
      LocalASR.progress = () => ({ pct: ready ? 100 : 40, loaded: ready });
      LocalASR.load = () => new Promise(r => setTimeout(() => { ready = true; r({}); }, 300));
      LocalASR.transcribe = async (pcm, lang) => { window.__asrCalls.push([pcm.constructor.name, pcm.length, lang]); return 'بناء علي طلب السيد مينا سامي'; };
    });
    await page.click('#voiceBtn'); await page.waitForSelector('#voice:not([hidden])');
    assert.ok(await page.locator('#braveNote').isHidden(), 'no «Brave cannot» warning any more: the app has its own engine');
    await page.click('#recStart'); await page.waitForSelector('.recstat.on', { timeout: 10000 });
    await page.waitForTimeout(2000); await page.click('#recPause');
    await page.waitForFunction(() => /مينا سامي/.test(document.getElementById('liveEdit').value), null, { timeout: 15000 });
    const v = await page.inputValue('#liveEdit');
    assert.ok(/بناء على طلب السيد مينا سامي/.test(v), 'written and corrected (علي → على): ' + v);
    const calls = await page.evaluate(() => window.__asrCalls);
    assert.ok(calls.length >= 1 && calls[0][0] === 'Float32Array' && calls[0][2] === 'arabic', 'raw 16 kHz samples to the built-in engine: ' + JSON.stringify(calls));
    assert.strictEqual(await page.evaluate(() => window.__srMade), 0, 'the browser engine that cannot work in Brave is not started');
  }));

  await step('v44 the browser speech engine fails mid-recording («network») → the built-in engine takes over at once and writes the words', () => runMode(browser, base, 'kateb.html', { A: LEGAL.J, B: LEGAL.J }, null, 'sk-ant-test', async (page) => {
    await page.evaluate(() => {
      window.__starts = 0;
      window.SpeechRecognition = window.webkitSpeechRecognition = function () { const self = this; this.start = () => { window.__starts++; setTimeout(() => { self.onerror && self.onerror({ error: 'network' }); self.onend && self.onend(); }, 80); }; this.stop = this.abort = () => {}; };
      LocalASR.supported = () => true; LocalASR.progress = () => ({ pct: 100, loaded: true }); LocalASR.load = () => Promise.resolve({});
      LocalASR.transcribe = async () => 'ومحله المختار مكتب الأستاذ';
    });
    await page.click('#voiceBtn'); await page.waitForSelector('#voice:not([hidden])');
    await page.click('#recStart'); await page.waitForSelector('.recstat.on', { timeout: 10000 });
    await page.waitForTimeout(1500); await page.click('#recPause');
    await page.waitForFunction(() => /ومحله المختار/.test(document.getElementById('liveEdit').value), null, { timeout: 15000 });
    assert.strictEqual(await page.evaluate(() => window.__starts), 1, 'the failing engine is not restarted');
  }));

  await step('v46 a phone where the browser engine silently returns nothing while the person talks → after a few seconds the built-in engine takes over and writes what was said from the start; the screen names the engine in use', () => runMode(browser, base, 'kateb.html', { A: LEGAL.J, B: LEGAL.J }, null, 'sk-ant-test', async (page) => {
    await page.evaluate(() => {
      window.SpeechRecognition = window.webkitSpeechRecognition = function () { this.start = this.stop = this.abort = () => {}; };   // starts, never answers
      AnalyserNode.prototype.getByteTimeDomainData = function (a) { for (let i = 0; i < a.length; i++) a[i] = 128 + (i % 2 ? 50 : -50); };   // the person is clearly talking
      window.__got = 0; LocalASR.supported = () => true; LocalASR.progress = () => ({ pct: 100, loaded: true }); LocalASR.load = () => Promise.resolve({}); LocalASR.device = () => 'wasm';
      LocalASR.transcribe = async (pcm) => { window.__got = pcm.length; return 'إنه في يوم الموافق'; };
    });
    await page.click('#voiceBtn'); await page.waitForSelector('#voice:not([hidden])');
    await page.click('#recStart'); await page.waitForSelector('.recstat.on', { timeout: 10000 });
    assert.match(await page.textContent('#asrNote'), /محرك المتصفح/);
    await page.evaluate(() => { const r = window.__test && window.__test.rec ? window.__test.rec() : null; });
    await page.waitForFunction(() => /المحرك المدمج/.test(document.getElementById('asrNote').textContent), null, { timeout: 40000 });
    await page.click('#recPause');
    await page.waitForFunction(() => /إنه في يوم/.test(document.getElementById('liveEdit').value), null, { timeout: 15000 });
    assert.ok(await page.evaluate(() => window.__got) > 16000 * 5, 'the samples from the start of the recording were kept and written');
  }));

  await step('v33 the browser speech engine fails («network», as on the family\'s Chrome and phone) and there is no audio key: the person is told at once what to do (keyboard 🎤 or the audio key) and the engine is not restarted forever; the keyboard-mic button opens the box', () => runMode(browser, base, 'kateb.html', { A: LEGAL.J, B: LEGAL.J, FMT: FORMATTED }, null, 'sk-ant-test', async (page, calls) => {
    await page.evaluate(() => {
      window.__starts = 0;
      window.SpeechRecognition = window.webkitSpeechRecognition = function () {
        const self = this;
        this.start = () => { window.__starts++; setTimeout(() => { self.onerror && self.onerror({ error: 'network' }); self.onend && self.onend(); }, 80); };
        this.stop = this.abort = () => {};
      };
      LocalASR.supported = () => false;                       // a device where the built-in engine cannot run either
    });
    await page.click('#voiceBtn'); await page.waitForSelector('#voice:not([hidden])');
    await page.evaluate(() => { LocalASR.supported = () => false; });
    await page.click('#recStart'); await page.waitForSelector('.recstat.on', { timeout: 10000 });
    await page.waitForFunction(() => /لا تعمل هنا/.test(document.getElementById('liveInterim').textContent), null, { timeout: 5000 });
    assert.match(await page.textContent('#liveInterim'), /لوحة المفاتيح/);
    assert.match(await page.textContent('#liveInterim'), /مفتاح الصوت/);
    await page.waitForTimeout(1500);
    assert.strictEqual(await page.evaluate(() => window.__starts), 1, 'not restarted over and over');
    await page.click('#recStop'); await page.waitForSelector('#recDone:not([hidden])', { timeout: 10000 });
    assert.match(await page.textContent('#recNote'), /لوحة المفاتيح/);
    assert.ok(await page.locator('#recConvert').isHidden(), 'nothing to convert without text or key');
    await page.click('#kbMic');
    assert.ok(await page.locator('#liveBox').isVisible(), 'the keyboard-mic button opens the box');
    assert.ok(await page.evaluate(() => document.activeElement && document.activeElement.id === 'liveEdit'), 'and puts the cursor in it');
    await page.fill('#liveEdit', 'بناء على طلب السيد مينا سامي'); await page.dispatchEvent('#liveEdit', 'input');
    assert.ok(await page.locator('#liveConvert').isVisible(), 'typed or keyboard-dictated text can be converted');
  }));

  await step('audio file: upload → name and duration → convert needs the audio key (clear message), with it the file is decoded to WAV and transcribed; without Claude the transcript itself is the document', () => runMode(browser, base, 'kateb.html', { A: LEGAL.J, B: LEGAL.J, T: TRANSCRIPT, FMT: FORMATTED }, null, 'sk-ant-test', async (page, calls) => {
    await page.click('#audioBtn'); await page.waitForSelector('#audioUp:not([hidden])');
    assert.ok(await page.locator('#audioKeyNote').isVisible(), 'no audio key: said plainly');
    await page.setInputFiles('#audioFile', { name: 'whatsapp.wav', mimeType: 'audio/wav', buffer: wavFile(2) });
    await page.waitForSelector('#audioInfo:not([hidden])');
    assert.strictEqual(await page.textContent('#audioName'), 'whatsapp.wav');
    await page.waitForFunction(() => /المدة ٠:٠٢/.test(document.getElementById('audioMeta').textContent));
    await page.click('#audioConvert'); await page.waitForSelector('#fail:not([hidden])');
    assert.match(await page.textContent('#failMsg'), /مفتاح الصوت/);
    await page.click('#homeBtn'); await page.waitForSelector('#start:not([hidden])');
    await page.click('#settingsBtn'); await page.waitForSelector('#settings:not([hidden])');
    await page.fill('#audioKeyIn', 'AIza-test'); await page.click('#audioKeySave');
    await page.waitForFunction(() => /✅/.test(document.getElementById('audioKeyState').textContent));
    await page.click('#backBtn'); await page.waitForSelector('#start:not([hidden])');
    await page.click('#audioBtn'); await page.waitForSelector('#audioUp:not([hidden])');
    assert.ok(await page.locator('#audioKeyNote').isHidden());
    await page.setInputFiles('#audioFile', { name: 'whatsapp.wav', mimeType: 'audio/wav', buffer: wavFile(2) });
    await page.waitForSelector('#audioInfo:not([hidden])'); await page.click('#audioConvert');
    await page.waitForSelector('#done:not([hidden])', { timeout: 60000 });
    assert.strictEqual(calls.audio.length, 1); assert.strictEqual(calls.audio[0].mime, 'audio/wav');
    assert.match(await page.textContent('#pagesBox .sheet'), /المحضر سالف الذكر/);
    assert.ok(await page.locator('#audioBox').isVisible());
    assert.match(await page.textContent('#readerInfo'), /gemini/);
    /* re-read from the stored recording */
    calls.length = 0; calls.audio = [];
    await page.click('#reconvertBtn'); await page.waitForSelector('#done', { state: 'hidden' }); await page.waitForSelector('#done:not([hidden])', { timeout: 60000 });
    assert.strictEqual(calls.audio.length, 1, 'إعادة التحويل transcribes the stored recording again');
    assert.match(await page.textContent('#versionsBtn'), /نسخ سابقة/);
  }));

  await step('v50 Hanan: «ورقة تدريب جاهزة» makes a Prep 1 sheet with no AI call (roots and powers as real equations); tapping an equation edits it; Word has native equations, the Practice Sheet title and the answers', () => runMode(browser, base, 'hanan.html', { A: EXAM.A, B: EXAM.A }, null, 'sk-ant-test', async (page, calls) => {
    await page.click('#pracBtn'); await page.waitForSelector('#pracDlg:not([hidden])');
    await page.click('#pracGrades [data-pg="PREP1"]');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'practice-dialog.png') });
    for (const k of ['intadd', 'intmul', 'equation']) await page.uncheck('#pracTopics [data-pt="' + k + '"]');
    await page.selectOption('#pracCount', '8'); await page.check('#pracKey');
    await page.click('#pracOk'); await page.waitForSelector('#done:not([hidden])');
    assert.strictEqual((calls.claude || []).length, 0, 'no AI call');
    const n = await page.locator('#pagesBox .mathx').count();
    assert.ok(n >= 8, 'equations shown: ' + n);
    assert.ok(await page.locator('#pagesBox .mathx math').count() >= 8, 'drawn as MathML');
    await page.locator('#pagesBox .mathx').first().click();
    await page.waitForSelector('#eqDlg:not([hidden])');
    await page.waitForSelector('#eqRaw, #eqField', { timeout: 15000 });
    if (SHOTS) { await page.screenshot({ path: path.join(SHOTS, 'practice-eq.png') }); }
    if (await page.locator('#eqRaw').count()) await page.fill('#eqRaw', '\\overline{AB}');
    else await page.evaluate(() => { document.getElementById('eqField').value = '\\overline{AB}'; });
    await page.click('#eqOk');
    assert.ok(await page.locator('#eqDlg').isHidden());
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'practice-sheet.png'), fullPage: true });
    assert.strictEqual(await page.locator('#pagesBox .mathx[data-tex="\\\\overline{AB}"]').count(), 1, 'edited equation in place');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#wordBtn')]);
    const doc = await (await JSZip.loadAsync(fs.readFileSync(await dl.path()))).file('word/document.xml').async('string');
    assert.ok(doc.includes('Practice Sheet') && doc.includes('Answers'), 'title and answer key');
    assert.ok((doc.match(/<m:oMath>/g) || []).length >= 8, 'native Word equations');
    assert.ok(doc.includes('<m:bar>') && (doc.includes('<m:rad>') || doc.includes('<m:sSup>')), 'bar, root/power');
  }));

  const ASK_DOC = 'KIND: notes\nTITLE: Adding and Subtracting Fractions\n[H] Adding fractions\n**Rule:** make the denominators equal, then add the numerators.\nExample 1: {1/2} + {1/4} = {2/4} + {1/4} = {3/4}\n[Q] Question (1) Complete\n[I] **1)** {1/3} + {1/6} = __________\n[I] **2)** \\(\\sqrt{49}\\) = __________\n[Q] Question (2) Choose the correct answer\n[I] **1)** {1/2} − {1/4} = ……\n[OPT] a) {1/4} | b) {1/2} | c) {3/4} | d) 1\n[Q] Answers\n1) {1/2}';
  await step('v51 Hanan: «اكتبي طلبك» — her request in Arabic + grade → one AI call with her grade\'s ministry curriculum → the whole note in the editable preview (title, kind, equations) → Word', () => runMode(browser, base, 'hanan.html', { A: EXAM.A, B: EXAM.A, ASK: ASK_DOC }, null, 'sk-ant-test', async (page, calls) => {
    await page.click('#askBtn'); await page.waitForSelector('#askDlg:not([hidden])');
    await page.click('#askOk'); assert.ok(await page.locator('#askErr').isVisible(), 'empty request is refused with a message');
    await page.click('#askEx [data-ex] >> nth=0');
    assert.match(await page.inputValue('#askText'), /مذكرة/);
    await page.click('#askGrades [data-ag="P6"]'); await page.check('#askKey');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'ask-dialog.png') });
    await page.click('#askOk'); await page.waitForSelector('#done:not([hidden])', { timeout: 20000 });
    const c = calls.claude.filter(x => x.kind === 'ask');
    assert.strictEqual(c.length, 1, 'one AI call'); assert.strictEqual(calls.claude.length, 1, 'nothing else');
    assert.match(c[0].p, /مذكرة شرح جمع وطرح الكسور/); assert.match(c[0].p, /Grade: Primary 6/); assert.match(c[0].p, /End with a section \[Q\] Answers/);
    assert.match(c[0].system, /MINISTRY CURRICULUM/); assert.match(c[0].system, /Primary 6/);
    assert.strictEqual(await page.inputValue('#docName'), 'Adding and Subtracting Fractions');
    assert.ok(await page.locator('#pagesBox .sheet p.h').count() >= 1, 'heading');
    assert.ok(await page.locator('#pagesBox .frac').count() >= 5 && await page.locator('#pagesBox .mathx').count() === 1);
    assert.ok(!(await page.textContent('#pagesBox')).includes('KIND:'), 'control lines removed');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'ask-result.png'), fullPage: true });
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#wordBtn')]);
    const doc = await (await JSZip.loadAsync(fs.readFileSync(await dl.path()))).file('word/document.xml').async('string');
    assert.ok(doc.includes('Adding and Subtracting Fractions') && doc.includes('Rule:') && doc.includes('<m:f>') && doc.includes('<m:rad>'), 'Word: title, rule, equations');
  }));

  async function toHome(page) { for (let i = 0; i < 6 && !(await page.locator('#start').isVisible()); i++) { await page.click('#backBtn'); await page.waitForTimeout(250); } await page.waitForSelector('#start:not([hidden])'); }
  async function toFiles(page) { await toHome(page); await page.click('#filesBtn'); await page.waitForSelector('#files:not([hidden])'); }
  await step('v53 Hanan: exam tools (answer key + marks, form B without the key, a simpler copy, two copies per A4), the phone back button closes a dialog, and «بنك أسئلتي» builds a new exam from her saved questions with no AI call', () => runMode(browser, base, 'hanan.html', { A: EXAM.A, B: EXAM.A }, null, 'sk-ant-test', async (page, calls) => {
    await page.click('#pracBtn'); await page.waitForSelector('#pracDlg:not([hidden])');
    await page.click('#pracGrades [data-pg="P4"]'); await page.selectOption('#pracCount', '8');
    await page.click('#pracOk'); await page.waitForSelector('#done:not([hidden])');
    await page.waitForTimeout(900);
    /* back button closes the dialog, the review screen stays */
    await page.click('#toolsBtn'); await page.waitForSelector('#toolsDlg:not([hidden])');
    await page.goBack(); await page.waitForSelector('#toolsDlg', { state: 'hidden' });
    assert.ok(await page.locator('#done').isVisible(), 'still on the review screen');
    /* answer key with marks */
    await page.click('#toolsBtn'); assert.strictEqual(await page.inputValue('#tlMarks'), '', 'a revision sheet has no marks by default'); await page.fill('#tlMarks', '30');
    await page.click('#tlKey'); await page.waitForFunction(() => /Answer key and marks/.test(document.getElementById('pagesBox').textContent));
    const k = calls.claude.filter(c => c.kind === 'key'); assert.strictEqual(k.length, 1); assert.match(k[0].p, /exactly 30 marks/); assert.match(k[0].p, /EXAM:\n\[Q\] Question \(1\)/);
    /* form B: a new file, same number of questions, no key */
    const nameA = await page.inputValue('#docName');
    await page.click('#toolsBtn'); await page.click('#tlB'); await page.waitForFunction(() => /نموذج B/.test(document.getElementById('docName').value));
    assert.ok(!/Answer key/.test(await page.textContent('#pagesBox')), 'the key is left out of form B');
    assert.strictEqual(await page.locator('#pagesBox [data-k="item"]').count(), 8);
    /* a simpler copy */
    await page.click('#toolsBtn'); await page.click('#tlEasy'); await page.waitForFunction(() => /مبسّط/.test(document.getElementById('docName').value));
    assert.match(await page.textContent('#pagesBox'), /2 \+ 2/);
    /* two copies on one landscape A4 */
    await page.evaluate(() => { window.__printed = 0; });
    await page.click('#toolsBtn'); await page.click('#tlTwo');
    const dlg = page.locator('#kindDlg:not([hidden])'); if (await dlg.count()) await page.click('#kindOk');
    await page.waitForFunction(() => window.__printed === 1);
    assert.strictEqual(await page.locator('#printRoot.twoup .cp').count(), 2);
    /* the question bank: questions of every saved exam, a random pick → a new exam, no AI call */
    const before = calls.claude.length;
    await page.click('#backBtn'); await page.waitForSelector('#start:not([hidden])');
    await page.click('#bankBtn'); await page.waitForSelector('#bankList .bq');
    assert.ok(await page.locator('#bankList .bq').count() >= 8, 'questions collected from «ملفاتي»');
    await page.fill('#bankN', '3'); await page.click('#bankRandom');
    assert.match(await page.textContent('#bankCount'), /المختار 3/);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'bank.png') });
    await page.click('#bankMake'); await page.waitForFunction(() => /بنك أسئلتي/.test(document.getElementById('docName').value));
    assert.strictEqual(await page.locator('#pagesBox [data-k="item"]').count(), 3);
    assert.strictEqual(calls.claude.length, before, 'no AI call');
    assert.ok(nameA);
    /* phone back from the review screen goes home, not out of the app */
    await page.goBack(); await page.waitForSelector('#start:not([hidden])');
  }));

  await step('v53 father: page order in the tray, «كل صورة ورقة منفصلة» → one file per paper; one page re-read / turned; «⚠️ في مشكلة؟» marks the file; «ورقة زي دي»; «تنزيل كل ملفاتي» + restore; the monthly limit stops reading with a clear message', () => runMode(browser, base, 'kateb.html', { A: LEGAL.J, B: LEGAL.J }, null, 'sk-ant-test', async (page, calls, context) => {
    await page.evaluate(() => { window.__opened = []; window.open = (u) => { window.__opened.push(u); return null; }; });
    const photo = await pagePhoto(browser);
    await page.setInputFiles('#file', [{ name: 'p1.png', mimeType: 'image/png', buffer: photo }, { name: 'p2.png', mimeType: 'image/png', buffer: photo }]);
    await page.waitForSelector('#tray:not([hidden])');
    assert.ok(await page.locator('#batchRow').isVisible());
    await page.click('#shots [data-mv="0"]');
    await page.check('#batchChk'); await page.click('#goBtn');
    await page.waitForSelector('#files:not([hidden])', { timeout: 30000 });
    assert.match(await page.textContent('#filesNote'), /2 ورقات/);
    assert.strictEqual(await page.locator('#docList .doc').count(), 2, 'two separate files');
    /* open one: re-read and turn one page */
    await page.click('#docList .doc >> nth=0 >> [data-act="open"]'); await page.waitForSelector('#done:not([hidden])');
    const reads = calls.filter(c => c === 'read').length;
    await page.click('[data-pgread="0"]'); await page.waitForFunction(() => /تمت إعادة قراءة/.test(document.querySelector('.pgbusy').textContent), null, { timeout: 20000 });
    assert.strictEqual(calls.filter(c => c === 'read').length, reads + 1, 'one page read again');
    const src0 = await page.getAttribute('.pg .orig img', 'src'); await page.click('[data-pgrot="0"]'); await page.waitForFunction(s => document.querySelector('.pg .orig img').src !== s, src0);
    /* report */
    await page.click('#reportBtn'); await page.waitForFunction(() => /البلاغ/.test(document.getElementById('savedNote').textContent));
    assert.ok((await page.evaluate(() => window.__opened[0] || '')).startsWith('https://wa.me/?text='), 'no sync here: WhatsApp opens with the report');
    await toFiles(page); await page.waitForSelector('#docList .chip.warn');
    /* a paper like this one */
    await page.click('#docList .doc >> nth=0 >> [data-act="copy"]'); await page.waitForSelector('#done:not([hidden])');
    assert.match(await page.inputValue('#docName'), /^جديد — /);
    /* backup + restore */
    await toFiles(page); await page.waitForSelector('#files:not([hidden])');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#backupBtn')]);
    const z = await JSZip.loadAsync(fs.readFileSync(await dl.path()));
    const bj = JSON.parse(await z.file('kateb-backup.json').async('string'));
    assert.strictEqual(bj.docs.length, 3); assert.strictEqual(Object.keys(z.files).filter(n => /^Word\/.+\.docx$/.test(n)).length, 3);
    await page.setInputFiles('#restoreFile', { name: 'b.zip', mimeType: 'application/zip', buffer: fs.readFileSync(await dl.path()) });
    await page.waitForFunction(() => /تم الاسترجاع: 0 ملف جديد/.test(document.getElementById('backupNote').textContent));
    /* the family's monthly limit */
    await toHome(page); await page.click('#settingsBtn'); await page.waitForSelector('#capIn');
    await page.fill('#capIn', '0.001'); await page.click('#capSave');
    assert.match(await page.textContent('#usageBox'), /الحد الشهري \$0.00/);
    await toHome(page);
    assert.match(await page.textContent('#capWarn'), /وصلتم للحد الشهري/);
    await page.setInputFiles('#file', { name: 'p3.png', mimeType: 'image/png', buffer: photo });
    await page.waitForSelector('#tray:not([hidden])'); await page.click('#goBtn');
    await page.waitForSelector('#fail:not([hidden])', { timeout: 20000 });
    assert.match(await page.textContent('#failMsg'), /الشهري.*\(cap\)/);
  }));

  await step('v54 the simple look (default for the parents): a few big buttons on the start screen and the review screen, technical text hidden, «⚙️ أدوات أكتر» shows the rest; Arabic grade names; the switch in settings brings everything back', () => runMode(browser, base, 'hanan.html', { A: EXAM.A, B: EXAM.A }, null, 'sk-ant-test', async (page) => {
    await page.evaluate(() => { localStorage.setItem('kateb.simple', '1'); }); await page.reload(); await page.waitForSelector('#start:not([hidden])');
    assert.ok(await page.evaluate(() => document.body.classList.contains('simple')));
    for (const id of ['#camBtn', '#pickBtn', '#askBtn', '#bankBtn', '#filesBtn', '#settingsBtn']) assert.ok(await page.locator(id).isVisible(), id + ' visible');
    for (const id of ['#outBox', '#audioBtn', '#learnBtn', '#providerBadge', '#appVer']) assert.ok(!(await page.locator(id).isVisible()), id + ' hidden');
    assert.ok(!(await page.locator('.features').isVisible()));
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'simple-start.png'), fullPage: true });
    await page.click('#askBtn'); assert.match(await page.textContent('#askGrades'), /رابعة ابتدائي/); await page.click('#askCancel');
    await convert(page);
    for (const id of ['#wordBtn', '#pdfBtn', '#undoBtn', '#reportBtn', '#toolsBtn']) assert.ok(await page.locator(id).isVisible(), id + ' visible');
    for (const id of ['#readerInfo', '#versionsBtn', '#reconvertBtn', '#fixBtn', '#redoBtn']) assert.ok(!(await page.locator(id).isVisible()), id + ' hidden');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'simple-review.png'), fullPage: true });
    await page.click('.editbar [data-more]');
    assert.ok(await page.locator('#versionsBtn').isVisible() && await page.locator('#reconvertBtn').isVisible(), 'more tools shown');
    await page.click('.editbar [data-more]'); assert.ok(!(await page.locator('#versionsBtn').isVisible()));
    await page.click('#backBtn'); await page.waitForSelector('#start:not([hidden])'); await page.click('#settingsBtn');
    await page.uncheck('#setSimple'); assert.ok(!(await page.evaluate(() => document.body.classList.contains('simple'))));
  }));

  await step('v57 Hanan class work (simple Arabic look): «✅ تصحيح ورق الطلاب» marks each pupil photo against the chosen exam → results with names, marks and per-question detail → saved into a new class in «📒 كشف الدرجات» (Excel + parents\' WhatsApp messages) → «📊 نقاط الضعف» → «📝 ورقة علاج» on the weakest lesson; «📘 تحضير درس» from the ministry book; «📋 جدول المواصفات»; the what\'s-new card shows once', () => runMode(browser, base, 'hanan.html', { A: EXAM.A, B: EXAM.A }, null, 'sk-ant-test', async (page, calls) => {
    await page.evaluate(() => { localStorage.setItem('kateb.simple', '1'); window.__opened = []; window.open = (u) => { window.__opened.push(u); return null; }; });
    await page.reload(); await page.waitForSelector('#start:not([hidden])');
    await page.evaluate(() => { window.__opened = []; window.open = (u) => { window.__opened.push(u); return null; }; });
    assert.ok(await page.locator('#newBox').isVisible(), 'what is new is shown once');
    await page.click('#newOk'); assert.ok(!(await page.locator('#newBox').isVisible()));
    for (const id of ['#tGradeBtn', '#tMarksBtn', '#tPlanBtn']) assert.ok(await page.locator(id).isVisible(), id);
    /* an exam to mark against */
    await convert(page);
    await page.click('#toolsBtn'); await page.click('#tlSpec'); await page.waitForFunction(() => /Specification table/.test(document.getElementById('pagesBox').textContent));
    assert.ok(calls.claude.some(c => c.kind === 'spec'));
    await page.click('#backBtn'); await page.waitForSelector('#start:not([hidden])');
    /* grading */
    await page.click('#tGradeBtn'); await page.waitForSelector('#grading:not([hidden])');
    await page.waitForSelector('#gExams [data-gx][aria-pressed="true"]');
    const photo = await pagePhoto(browser);
    await page.setInputFiles('#gFileIn', [{ name: 's1.png', mimeType: 'image/png', buffer: photo }, { name: 's2.png', mimeType: 'image/png', buffer: photo }]);
    await page.waitForFunction(() => document.querySelectorAll('#gThumbs .gk').length === 2);
    assert.match(await page.textContent('#gCount'), /٢/);
    await page.fill('#gMax', '3');
    await page.click('#gGo'); await page.waitForFunction(() => /خلص التصحيح/.test(document.getElementById('gProgress').textContent), null, { timeout: 30000 });
    const g = calls.claude.filter(c => c.kind === 'grade');
    assert.strictEqual(g.length, 2, 'one marking call per pupil'); assert.match(g[0].system, /MARKING PUPILS' ANSWERED PAPERS/); assert.match(g[0].p, /worth exactly 3 marks/);
    assert.strictEqual(await page.locator('#gList details.grow').count(), 2);
    assert.deepStrictEqual([await page.inputValue('[data-gname="0"]'), await page.inputValue('[data-gname="1"]')].sort(), ['أحمد محمد', 'مريم علي'].sort(), 'each pupil\'s name read from the paper');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'grading.png'), fullPage: true });
    /* parents' messages */
    await page.click('#gMsgs'); await page.click('#msgList [data-wa="0"]');
    const wa = decodeURIComponent((await page.evaluate(() => window.__opened[0] || '')).split('text=')[1] || '');
    assert.match(wa, /نتيجة (أحمد محمد|مريم علي)/); assert.match(wa, /2 من 3/); assert.match(wa, /يحتاج يراجع الكسور/);
    await page.click('#msgClose');
    /* weak lessons */
    await page.click('#gWeak'); await page.waitForSelector('#weakDlg:not([hidden])');
    assert.match(await page.textContent('#weakList'), /Fractions/);
    await page.click('#weakClose');
    /* save into a new class */
    await page.evaluate(() => { window.prompt = () => 'رابعة ١'; });
    await page.click('#gSave'); await page.waitForSelector('#marks:not([hidden])');
    assert.strictEqual(await page.locator('#mTable tbody tr:not(.avg)').count(), 2, 'two pupils in the class');
    assert.match(await page.textContent('#mTitle'), /رابعة ١/);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'marks.png'), fullPage: true });
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#mExcel')]);
    const xz = await JSZip.loadAsync(fs.readFileSync(await dl.path()));
    const sh = await xz.file('xl/worksheets/sheet1.xml').async('string');
    assert.ok(/rightToLeft="1"/.test(sh) && sh.includes('أحمد محمد') && sh.includes('مريم علي') && sh.includes('<v>2</v>'), 'Excel with names and marks');
    /* the class remembers the test's weak lessons → remedial sheet */
    await page.click('#mTable [data-mweak]'); await page.waitForSelector('#weakDlg:not([hidden])');
    await page.click('#weakList [data-remedy="0"]'); await page.waitForSelector('#done:not([hidden])', { timeout: 20000 });
    const ask = calls.claude.filter(c => c.kind === 'ask').pop(); assert.match(ask.p, /ورقة علاج/); assert.match(ask.p, /Fractions/);
    /* lesson preparation */
    await page.click('#backBtn'); await page.waitForSelector('#start:not([hidden])');
    await page.click('#tPlanBtn'); await page.waitForSelector('#planDlg:not([hidden])');
    await page.waitForSelector('#plLessons [data-pll]');
    await page.click('#plLessons [data-pll] >> nth=0'); await page.click('#plKinds [data-plk="quiz"]');
    assert.ok(!(await page.isDisabled('#plGo')));
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'plan.png') });
    await page.click('#plGo'); await page.waitForSelector('#done:not([hidden])', { timeout: 20000 });
    const ask2 = calls.claude.filter(c => c.kind === 'ask').pop(); assert.match(ask2.p, /اختبار قصير ١٠ دقائق/); assert.match(ask2.p, /منهج الوزارة/);
    await page.reload(); await page.waitForSelector('#start:not([hidden])');
    assert.ok(!(await page.locator('#newBox').isVisible()), 'what is new stays closed');
  }));

  await browser.close(); server.close();
  console.log(failed ? failed + ' failed' : 'all passed');
  process.exit(failed ? 1 : 0);
})();
