(function () {
  'use strict';

  const Data = window.ClassRescueData;
  const Engine = window.ClassRescueEngine;

  const STORAGE_KEY = 'classrescue_state_v1';

  // Local UI-only state (not shared until Admin approves)
  const ui = {
    role: 'admin',
    facultyName: Data.TEACHERS[0].name,
    studentClass: Data.CLASSES[0],
    pendingPreview: null,
    pendingRequestId: null,
    pendingClarifyContext: '',
    lastParserSource: '',
    fallbackReason: '',
    isLoading: false,
    toastTimer: null,
  };

  function createInitialState() {
    return {
      timetable: Data.cloneTimetable(Data.BASE_TIMETABLE).map((entry) => ({
        ...entry,
        status: 'ok',
        prevStart: entry.start,
        prevEnd: entry.end,
        prevFaculty: entry.faculty,
        prevRoom: entry.room,
        reason: '',
        brokeEarlierFix: false,
      })),
      disruptions: [],
      notices: [], // { id, text, changes, createdAt }
      requests: [], // { id, faculty, message, status: 'pending'|'approved'|'rejected', createdAt, resolvedAt? }
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createInitialState();
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.timetable) || parsed.timetable.length === 0) {
        return createInitialState();
      }
      return {
        timetable: parsed.timetable,
        disruptions: Array.isArray(parsed.disruptions) ? parsed.disruptions : [],
        notices: Array.isArray(parsed.notices) ? parsed.notices : [],
        requests: Array.isArray(parsed.requests) ? parsed.requests : [],
      };
    } catch {
      return createInitialState();
    }
  }

  let state = loadState();

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      showToast('Could not save to browser storage.');
    }
  }

  function showToast(message) {
    const el = document.getElementById('toast');
    el.textContent = message;
    el.hidden = false;
    if (ui.toastTimer) clearTimeout(ui.toastTimer);
    ui.toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 2600);
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatTimestamp(iso) {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  }

  function makeId(prefix) {
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  }

  function getBaseEntry(id) {
    return Data.BASE_TIMETABLE.find((e) => e.id === id) || null;
  }

  // ==================== PARSER (GEMINI + KEYWORD FALLBACK) ====================
  const PARSE_TIMEOUT_MS = 15000;

  async function parseWithBackend(message) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PARSE_TIMEOUT_MS);
    try {
      const res = await fetch('/api/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message }),
        signal: controller.signal,
      });

      const contentType = res.headers.get('content-type') || '';
      const isJson = contentType.includes('application/json');
      const data = isJson ? await res.json() : null;

      if (!res.ok) {
        const errMsg = data?.error || `HTTP ${res.status}`;
        throw new Error(`HTTP ${res.status}: ${errMsg}`);
      }

      if (!data || typeof data !== 'object') {
        throw new Error('Non-JSON response from /api/parse');
      }

      if (data.fallback) {
        throw new Error(data.error || 'Fallback requested');
      }

      const validated = Engine.validateParsedResult(data);
      return { ...validated, source: 'gemini', fallbackNote: '' };
    } catch (err) {
      const isTimeout = err?.name === 'AbortError';
      const detail = isTimeout
        ? `timed out after ${PARSE_TIMEOUT_MS / 1000}s`
        : err?.message || 'unknown error';
      console.warn(`[ClassRescue] /api/parse failed (${detail}); using keyword parser.`);
      const fallback = Engine.keywordParse(message);
      return {
        ...fallback,
        source: 'keyword',
        fallbackNote: isTimeout
          ? 'AI parser timed out — using keyword parser.'
          : 'AI parser unavailable — using keyword parser.',
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async function handleFixSubmit(rawInput, linkedRequestId = null) {
    const trimmed = String(rawInput || '').trim();
    if (!trimmed) {
      // U6: empty -> nothing happens
      return;
    }

    setLoading(true);
    try {
      let result;

      // If we have an earlier incomplete message waiting for clarification (U7),
      // try standalone first in case the user typed a brand-new complete request.
      if (ui.pendingClarifyContext && !linkedRequestId) {
        const standalone = await parseWithBackend(trimmed);
        if (standalone.items && standalone.items.length > 0) {
          result = standalone;
          ui.pendingClarifyContext = '';
        } else {
          const combinedText = `${ui.pendingClarifyContext} ${trimmed}`.trim();
          result = await parseWithBackend(combinedText);
          if (result.items.length === 0) {
            ui.pendingClarifyContext = combinedText;
          } else {
            ui.pendingClarifyContext = '';
          }
        }
      } else {
        result = await parseWithBackend(trimmed);
        if (result.items.length === 0 && result.question) {
          ui.pendingClarifyContext = trimmed;
        } else {
          ui.pendingClarifyContext = '';
        }
      }

      ui.lastParserSource = result.source;
      ui.fallbackReason = result.fallbackNote;

      if (result.items.length === 0) {
        ui.pendingPreview = null;
        ui.pendingRequestId = linkedRequestId;
        renderClarifying(result.question);
        renderAll();
        return;
      }

      renderClarifying('');
      const proposal = Engine.resolveTimetable(
        state.timetable,
        state.disruptions,
        result.items
      );

      ui.pendingPreview = proposal;
      ui.pendingRequestId = linkedRequestId;
      renderAll();
    } finally {
      setLoading(false);
    }
  }

  function setLoading(loading) {
    ui.isLoading = loading;
    const btn = document.getElementById('btn-fix');
    btn.disabled = loading;
    btn.textContent = loading ? 'Reading your message…' : 'Fix timetable';
  }

  function renderClarifying(question) {
    const box = document.getElementById('clarifying-box');
    const text = document.getElementById('clarifying-text');
    const ctx = document.getElementById('clarifying-context');

    if (!question) {
      box.hidden = true;
      text.textContent = '';
      ctx.hidden = true;
      ctx.textContent = '';
      return;
    }

    box.hidden = false;
    text.textContent = question;
    if (ui.pendingClarifyContext) {
      ctx.hidden = false;
      ctx.textContent = `Remembered context: "${ui.pendingClarifyContext}" — reply with the missing detail to continue.`;
    } else {
      ctx.hidden = true;
    }
  }

  // ==================== ADMIN APPROVE / REJECT / RESET ====================
  function approvePreview() {
    if (!ui.pendingPreview) return;

    // Recheck clashes at approval time against latest state (Section 7)
    const recheck = Engine.resolveTimetable(
      state.timetable,
      state.disruptions,
      ui.pendingPreview.newItems
    );

    if (!recheck.clashCheck.ok) {
      ui.pendingPreview = recheck;
      showToast('Approval blocked: clash check failed.');
      renderAll();
      return;
    }

    state.timetable = recheck.timetable;
    state.disruptions = recheck.disruptions;

    if (recheck.changes.length > 0) {
      state.notices.unshift({
        id: makeId('notice'),
        text: recheck.notice,
        changes: recheck.changes,
        createdAt: new Date().toISOString(),
      });
    }

    if (ui.pendingRequestId) {
      const req = state.requests.find((r) => r.id === ui.pendingRequestId);
      if (req) {
        req.status = 'approved';
        req.resolvedAt = new Date().toISOString();
      }
    }

    saveState();

    const changedCount = recheck.changes.filter((c) => c.status === 'changed').length;
    const unfixedCount = recheck.changes.filter((c) => c.status === 'not_fixed').length;

    ui.pendingPreview = null;
    ui.pendingRequestId = null;
    ui.pendingClarifyContext = '';
    document.getElementById('admin-message').value = '';
    renderClarifying('');

    if (unfixedCount > 0) {
      showToast(`Approved with ${unfixedCount} class needing a manual decision.`);
    } else if (changedCount > 0) {
      showToast(`Timetable updated (${changedCount} class${changedCount === 1 ? '' : 'es'} changed).`);
    } else {
      showToast('Disruption recorded. No classes affected.');
    }

    renderAll();
  }

  function rejectPreview() {
    if (ui.pendingRequestId) {
      const req = state.requests.find((r) => r.id === ui.pendingRequestId);
      if (req && req.status === 'pending') {
        req.status = 'rejected';
        req.resolvedAt = new Date().toISOString();
        saveState();
      }
    }
    ui.pendingPreview = null;
    ui.pendingRequestId = null;
    showToast('Proposed fix rejected. Timetable unchanged.');
    renderAll();
  }

  function resetDay() {
    state = createInitialState();
    ui.pendingPreview = null;
    ui.pendingRequestId = null;
    ui.pendingClarifyContext = '';
    ui.lastParserSource = '';
    ui.fallbackReason = '';
    document.getElementById('admin-message').value = '';
    renderClarifying('');
    saveState();
    showToast('Timetable reset to the original schedule.');
    renderAll();
  }

  // ==================== RENDERING HELPERS ====================
  function renderCellDiff(currentVal, baseVal, formatter, isChangedOrBad) {
    const fmt = formatter || ((v) => v);
    const curText = escapeHtml(fmt(currentVal));
    if (isChangedOrBad && currentVal !== baseVal) {
      return `<span class="old-val">${escapeHtml(fmt(baseVal))}</span><span class="new-val">${curText}</span>`;
    }
    return curText;
  }

  function renderBoardRows(entries, options = {}) {
    const { showClassColumn = true } = options;
    return entries
      .map((entry) => {
        const base = getBaseEntry(entry.id) || entry;
        const isChanged = entry.status === 'changed';
        const isBad = entry.status === 'not_fixed';
        const isDiff = isChanged || isBad;
        const rowClass = isBad ? 'row-bad' : isChanged ? 'row-changed' : '';

        const timeChanged = entry.start !== base.start || entry.end !== base.end;
        const timeHtml =
          isDiff && timeChanged
            ? `<span class="old-val">${escapeHtml(Data.formatPeriod(base.start, base.end))}</span><span class="new-val">${escapeHtml(Data.formatPeriod(entry.start, entry.end))}</span>`
            : escapeHtml(Data.formatPeriod(entry.start, entry.end));

        const facultyHtml = renderCellDiff(entry.faculty, base.faculty, null, isDiff);
        const roomHtml = renderCellDiff(entry.room, base.room, (r) => Data.formatRoom(r), isDiff);

        let statusHtml = '<span class="row-tag row-tag-ok">On time</span>';
        if (isBad) {
          statusHtml =
            '<span class="row-tag row-tag-bad">Not fixed</span><span class="manual-note">Needs a manual decision.</span>';
        } else if (isChanged) {
          statusHtml = '<span class="row-tag row-tag-changed">Changed</span>';
        }

        const kindBadge =
          entry.kind === 'lab' ? '<span class="subject-meta">Lab</span>' : '';

        return `
          <tr class="${rowClass}">
            <td class="time-cell">${timeHtml}</td>
            ${showClassColumn ? `<td><span class="class-badge">${escapeHtml(entry.className)}</span></td>` : ''}
            <td class="subject-cell">${escapeHtml(entry.subject)}${kindBadge}</td>
            <td>${facultyHtml}</td>
            <td>${roomHtml}</td>
            <td>${statusHtml}</td>
          </tr>
        `;
      })
      .join('');
  }

  function updateBoardStatusPill(pillEl, entries) {
    const badCount = entries.filter((e) => e.status === 'not_fixed').length;
    const changedCount = entries.filter((e) => e.status === 'changed').length;

    pillEl.className = 'status-pill';
    if (badCount > 0) {
      pillEl.classList.add('status-bad');
      pillEl.textContent = `${badCount} not fixed`;
    } else if (changedCount > 0) {
      pillEl.classList.add('status-changed');
      pillEl.textContent = `${changedCount} changed`;
    } else {
      pillEl.classList.add('status-ok');
      pillEl.textContent = 'All clear';
    }
  }

  function renderAdminView() {
    const activeBoard = ui.pendingPreview ? ui.pendingPreview.timetable : state.timetable;
    const activeDisruptions = ui.pendingPreview
      ? ui.pendingPreview.disruptions
      : state.disruptions;

    document.getElementById('admin-timetable-body').innerHTML = renderBoardRows(activeBoard, {
      showClassColumn: true,
    });
    updateBoardStatusPill(document.getElementById('board-status-pill'), activeBoard);

    document.getElementById('board-preview-tag').hidden = !ui.pendingPreview;

    // Active disruptions bar
    const dBar = document.getElementById('active-disruptions-bar');
    const dList = document.getElementById('active-disruptions-list');
    if (activeDisruptions.length === 0) {
      dBar.hidden = true;
      dList.innerHTML = '';
    } else {
      dBar.hidden = false;
      dList.innerHTML = activeDisruptions
        .map((d) => `<span class="disruption-chip">${escapeHtml(Engine.formatDisruptionLabel(d))}</span>`)
        .join('');
    }

    // Parser badge & fallback notice
    const parserBadge = document.getElementById('parser-badge');
    const fallbackNote = document.getElementById('fallback-note');
    if (!ui.lastParserSource) {
      parserBadge.hidden = true;
      fallbackNote.hidden = true;
    } else if (ui.lastParserSource === 'gemini') {
      parserBadge.hidden = false;
      parserBadge.className = 'parser-badge parser-ai';
      parserBadge.textContent = 'Parsed by Gemini AI';
      fallbackNote.hidden = true;
    } else {
      parserBadge.hidden = false;
      parserBadge.className = 'parser-badge parser-keyword';
      parserBadge.textContent = 'Keyword parser';
      fallbackNote.hidden = false;
      fallbackNote.textContent =
        ui.fallbackReason || 'AI parser unavailable — using keyword parser.';
    }

    // Suggested Fix panel
    const fixEmpty = document.getElementById('fix-empty');
    const fixContent = document.getElementById('fix-content');
    const clashPill = document.getElementById('clash-pill');

    if (!ui.pendingPreview) {
      fixEmpty.hidden = false;
      fixContent.hidden = true;
      clashPill.hidden = true;
    } else {
      fixEmpty.hidden = true;
      fixContent.hidden = false;

      const { changes, clashCheck, repairedEarlierFixes, newItems } = ui.pendingPreview;
      clashPill.hidden = false;
      if (clashCheck.ok) {
        clashPill.className = 'clash-pill clash-ok';
        clashPill.textContent = 'Clash check passed';
      } else {
        clashPill.className = 'clash-pill clash-bad';
        clashPill.textContent = `${clashCheck.clashes.length} clash(es)`;
      }

      const summaryEl = document.getElementById('fix-summary');
      const unfixed = changes.filter((c) => c.status === 'not_fixed').length;
      if (changes.length === 0) {
        const labels = newItems.map((d) => Engine.formatDisruptionLabel(d)).join(', ');
        summaryEl.textContent = `No classes affected (${labels}).`;
      } else if (unfixed > 0) {
        summaryEl.textContent = `${changes.length} class${changes.length === 1 ? '' : 'es'} affected — ${unfixed} needs a manual decision.`;
      } else {
        summaryEl.textContent = `${changes.length} class${changes.length === 1 ? '' : 'es'} affected — ready to approve.`;
      }

      const brokenAlert = document.getElementById('fix-broken-alert');
      if (repairedEarlierFixes.length > 0) {
        brokenAlert.hidden = false;
        brokenAlert.textContent = `An earlier fix no longer works for: ${repairedEarlierFixes.join(', ')}. Updated below.`;
      } else {
        brokenAlert.hidden = true;
      }

      const clashAlert = document.getElementById('fix-clash-alert');
      if (!clashCheck.ok) {
        clashAlert.hidden = false;
        clashAlert.textContent = clashCheck.clashes.join(' ');
      } else {
        clashAlert.hidden = true;
      }

      const changesList = document.getElementById('fix-changes-list');
      if (changes.length === 0) {
        changesList.innerHTML =
          '<div class="fix-item"><p class="fix-reason">No scheduled classes clash with this disruption right now. Approving saves it so later changes will respect it.</p></div>';
      } else {
        changesList.innerHTML = changes
          .map((c) => {
            const isBad = c.status === 'not_fixed';
            const beforeLabel = `${Data.formatPeriod(c.before.start, c.before.end)} · ${c.before.faculty} · ${Data.formatRoom(c.before.room)}`;
            const afterLabel = isBad
              ? 'Needs a manual decision'
              : `${Data.formatPeriod(c.after.start, c.after.end)} · ${c.after.faculty} · ${Data.formatRoom(c.after.room)}`;
            return `
              <div class="fix-item ${isBad ? 'fix-item-bad' : ''}">
                <div class="fix-item-head">
                  <span class="fix-item-title">${escapeHtml(c.className)} ${escapeHtml(c.subject)}</span>
                  <span class="row-tag ${isBad ? 'row-tag-bad' : 'row-tag-changed'}">${isBad ? 'Not fixed' : 'Changed'}</span>
                </div>
                <div class="fix-diff">
                  <span class="diff-pill diff-old">${escapeHtml(beforeLabel)}</span>
                  <span aria-hidden="true">→</span>
                  <span class="diff-pill ${isBad ? '' : 'diff-new'}">${escapeHtml(afterLabel)}</span>
                </div>
                <p class="fix-reason">${escapeHtml(c.reason)}</p>
              </div>
            `;
          })
          .join('');
      }

      document.getElementById('btn-approve').disabled = !clashCheck.ok;
    }

    // Student notice box
    const noticeEmpty = document.getElementById('notice-empty');
    const noticeBox = document.getElementById('notice-text');
    const noticeSub = document.getElementById('notice-sub');
    const copyBtn = document.getElementById('btn-copy-notice');

    let displayedNotice = '';
    if (ui.pendingPreview && ui.pendingPreview.notice) {
      displayedNotice = ui.pendingPreview.notice;
      noticeSub.textContent = 'Preview notice (approve to send to students)';
    } else if (state.notices.length > 0) {
      displayedNotice = state.notices[0].text;
      noticeSub.textContent = `Latest approved notice (${formatTimestamp(state.notices[0].createdAt)})`;
    } else {
      noticeSub.textContent = 'Ready to share with students';
    }

    if (displayedNotice) {
      noticeEmpty.hidden = true;
      noticeBox.hidden = false;
      noticeBox.textContent = displayedNotice;
      copyBtn.disabled = false;
    } else {
      noticeEmpty.hidden = false;
      noticeBox.hidden = true;
      noticeBox.textContent = '';
      copyBtn.disabled = true;
    }

    // Faculty requests in Admin
    const pendingCount = state.requests.filter((r) => r.status === 'pending').length;
    const badge = document.getElementById('admin-pending-badge');
    badge.hidden = pendingCount === 0;
    badge.textContent = String(pendingCount);
    document.getElementById('requests-count').textContent = `${pendingCount} pending`;

    const reqList = document.getElementById('admin-requests-list');
    if (state.requests.length === 0) {
      reqList.innerHTML =
        '<div class="empty-state empty-compact"><p class="empty-sub">No faculty requests yet. Switch to Faculty to submit one.</p></div>';
    } else {
      reqList.innerHTML = state.requests
        .map((r) => {
          const statusClass = `req-${r.status}`;
          const actions =
            r.status === 'pending'
              ? `<button type="button" class="btn btn-primary btn-sm" data-review-req="${escapeHtml(r.id)}">Review fix</button>`
              : '';
          return `
            <div class="request-card">
              <div class="request-head">
                <div>
                  <span class="request-who">${escapeHtml(r.faculty)}</span>
                  <span class="request-meta"> · ${escapeHtml(formatTimestamp(r.createdAt))}</span>
                </div>
                <span class="req-status ${statusClass}">${escapeHtml(r.status)}</span>
              </div>
              <p class="request-msg">${escapeHtml(r.message)}</p>
              ${actions}
            </div>
          `;
        })
        .join('');

      reqList.querySelectorAll('[data-review-req]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const req = state.requests.find((item) => item.id === btn.dataset.reviewReq);
          if (!req) return;
          const composed = `${req.faculty} says: ${req.message}`;
          document.getElementById('admin-message').value = composed;
          // Ensure entity name is explicit even if faculty wrote "I am on leave after 11"
          const parseText = /\b(patil|kulkarni|joshi|deshmukh|lab\s*\d|room\s*\d|30[1-3])\b/i.test(
            req.message
          )
            ? req.message
            : req.message
                .replace(/\bI\s+am\b/gi, `${req.faculty} is`)
                .replace(/\bI'm\b/gi, `${req.faculty} is`)
                .replace(/\bI\s+will\b/gi, `${req.faculty} will`)
                .replace(/\bI\s+won't\b/gi, `${req.faculty} won't`)
                .replace(/\bI\s+can't\b/gi, `${req.faculty} can't`)
                .replace(/\bmy\b/gi, `${req.faculty}'s`)
                .replace(/^(?!\b(patil|kulkarni|joshi|deshmukh)\b)/i, `${req.faculty} `);
          handleFixSubmit(parseText, req.id);
        });
      });
    }
  }

  function renderResources() {
    const grid = document.getElementById('resource-grid');
    const teacherItems = Data.TEACHERS.map(
      (t) =>
        `<div class="resource-item"><span class="resource-name">${escapeHtml(t.name)}</span><span class="resource-time">${escapeHtml(Data.formatRangeList(t.freePeriods))}</span></div>`
    );
    const roomItems = Data.ROOMS.map(
      (r) =>
        `<div class="resource-item"><span class="resource-name">${escapeHtml(Data.formatRoom(r.name))}</span><span class="resource-time">${escapeHtml(Data.formatRangeList(r.freePeriods))}</span></div>`
    );
    grid.innerHTML = [...teacherItems, ...roomItems].join('');
  }

  function renderFacultyView() {
    const select = document.getElementById('faculty-select');
    if (select.options.length === 0) {
      select.innerHTML = Data.TEACHERS.map(
        (t) => `<option value="${escapeHtml(t.name)}">${escapeHtml(t.name)}</option>`
      ).join('');
    }
    select.value = ui.facultyName;

    const teacherMeta = Data.TEACHERS.find((t) => t.name === ui.facultyName);
    document.getElementById('faculty-free-info').textContent =
      `Listed free periods: ${Data.formatRangeList(teacherMeta?.freePeriods || [])}`;

    // Show classes currently taught by this teacher OR originally taught by this teacher
    const ownClasses = state.timetable.filter((entry) => {
      const base = getBaseEntry(entry.id);
      return entry.faculty === ui.facultyName || (base && base.faculty === ui.facultyName);
    });

    const body = document.getElementById('faculty-timetable-body');
    const emptyMsg = document.getElementById('faculty-empty-classes');
    if (ownClasses.length === 0) {
      body.innerHTML = '';
      emptyMsg.hidden = false;
    } else {
      emptyMsg.hidden = true;
      body.innerHTML = renderBoardRows(ownClasses, { showClassColumn: true });
    }
    updateBoardStatusPill(document.getElementById('faculty-status-pill'), ownClasses);

    // Faculty request history
    const mine = state.requests.filter((r) => r.faculty === ui.facultyName);
    const listEl = document.getElementById('faculty-requests-list');
    if (mine.length === 0) {
      listEl.innerHTML =
        '<div class="empty-state empty-compact"><p class="empty-sub">No requests sent yet.</p></div>';
    } else {
      listEl.innerHTML = mine
        .map(
          (r) => `
          <div class="request-card">
            <div class="request-head">
              <span class="request-meta">Sent at ${escapeHtml(formatTimestamp(r.createdAt))}</span>
              <span class="req-status req-${escapeHtml(r.status)}">${escapeHtml(r.status)}</span>
            </div>
            <p class="request-msg" style="margin-bottom:0">${escapeHtml(r.message)}</p>
          </div>
        `
        )
        .join('');
    }
  }

  function renderStudentView() {
    const select = document.getElementById('student-select');
    select.value = ui.studentClass;

    document.getElementById('student-board-heading').textContent = `${ui.studentClass} timetable`;

    const classEntries = state.timetable.filter((e) => e.className === ui.studentClass);
    document.getElementById('student-timetable-body').innerHTML = renderBoardRows(classEntries, {
      showClassColumn: false,
    });
    updateBoardStatusPill(document.getElementById('student-status-pill'), classEntries);

    const changedCount = classEntries.filter((e) => e.status === 'changed').length;
    const badCount = classEntries.filter((e) => e.status === 'not_fixed').length;
    const summaryEl = document.getElementById('student-update-summary');
    if (badCount > 0) {
      summaryEl.textContent = `${badCount} class needs coordinator decision`;
    } else if (changedCount > 0) {
      summaryEl.textContent = `${changedCount} change${changedCount === 1 ? '' : 's'} highlighted below`;
    } else {
      summaryEl.textContent = 'Running as originally scheduled';
    }

    // Filter approved notices to this student's class only (A3 check)
    const relevantNotices = state.notices
      .map((n) => ({
        ...n,
        filteredText: Engine.buildNotice(n.changes, ui.studentClass),
        hasBad: (n.changes || []).some(
          (c) => c.className === ui.studentClass && c.status === 'not_fixed'
        ),
      }))
      .filter((n) => Boolean(n.filteredText));

    const noticesEl = document.getElementById('student-notices-list');
    if (relevantNotices.length === 0) {
      noticesEl.innerHTML = `<div class="empty-state empty-compact"><p class="empty-sub">No timetable changes for ${escapeHtml(ui.studentClass)} today.</p></div>`;
    } else {
      noticesEl.innerHTML = relevantNotices
        .map(
          (n) => `
          <div class="student-notice-card ${n.hasBad ? 'is-bad' : ''}">
            <div class="student-notice-time">Approved at ${escapeHtml(formatTimestamp(n.createdAt))}</div>
            <p class="student-notice-body">${escapeHtml(n.filteredText)}</p>
          </div>
        `
        )
        .join('');
    }
  }

  function renderRoleVisibility() {
    document.querySelectorAll('.role-btn').forEach((btn) => {
      const active = btn.dataset.role === ui.role;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    document.getElementById('view-admin').hidden = ui.role !== 'admin';
    document.getElementById('view-faculty').hidden = ui.role !== 'faculty';
    document.getElementById('view-student').hidden = ui.role !== 'student';
  }

  function renderAll() {
    renderRoleVisibility();
    renderAdminView();
    renderFacultyView();
    renderStudentView();
  }

  // ==================== EVENT BINDINGS ====================
  function bindEvents() {
    // Role switcher
    document.querySelectorAll('.role-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.role = btn.dataset.role;
        renderAll();
      });
    });

    // Admin fix submit
    const adminMsg = document.getElementById('admin-message');
    document.getElementById('btn-fix').addEventListener('click', () => {
      handleFixSubmit(adminMsg.value, null);
    });
    adminMsg.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        handleFixSubmit(adminMsg.value, null);
      }
    });

    // Quick sample chips
    document.querySelectorAll('.chip[data-sample]').forEach((chip) => {
      chip.addEventListener('click', () => {
        adminMsg.value = chip.dataset.sample;
        adminMsg.focus();
      });
    });

    // Clear clarifying context
    document.getElementById('btn-cancel-clarify').addEventListener('click', () => {
      ui.pendingClarifyContext = '';
      renderClarifying('');
    });

    // Approve / Reject / Reset
    document.getElementById('btn-approve').addEventListener('click', approvePreview);
    document.getElementById('btn-reject').addEventListener('click', rejectPreview);
    document.getElementById('btn-reset-day').addEventListener('click', resetDay);

    // Copy student notice
    document.getElementById('btn-copy-notice').addEventListener('click', async () => {
      const text = document.getElementById('notice-text').textContent;
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        // Fallback copy method
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      const btn = document.getElementById('btn-copy-notice');
      const prev = btn.textContent;
      btn.textContent = 'Copied!';
      showToast('Full student notice copied.');
      setTimeout(() => {
        btn.textContent = prev;
      }, 1800);
    });

    // Faculty controls
    document.getElementById('faculty-select').addEventListener('change', (e) => {
      ui.facultyName = e.target.value;
      renderFacultyView();
    });

    document.getElementById('btn-send-request').addEventListener('click', () => {
      const ta = document.getElementById('faculty-message');
      const feedback = document.getElementById('faculty-send-feedback');
      const msg = ta.value.trim();
      if (!msg) return;

      state.requests.unshift({
        id: makeId('req'),
        faculty: ui.facultyName,
        message: msg,
        status: 'pending',
        createdAt: new Date().toISOString(),
      });
      saveState();
      ta.value = '';
      feedback.textContent = 'Sent to Admin.';
      showToast(`Request sent from ${ui.facultyName}.`);
      setTimeout(() => {
        feedback.textContent = '';
      }, 2600);
      renderAll();
    });

    // Student controls
    document.getElementById('student-select').addEventListener('change', (e) => {
      ui.studentClass = e.target.value;
      renderStudentView();
    });

    // Cross-tab synchronization via localStorage storage event
    window.addEventListener('storage', (e) => {
      if (e.key !== STORAGE_KEY) return;
      state = loadState();
      // If another tab modified state while we have a preview, drop stale preview or keep fresh
      if (ui.pendingPreview) {
        ui.pendingPreview = Engine.resolveTimetable(
          state.timetable,
          state.disruptions,
          ui.pendingPreview.newItems
        );
      }
      renderAll();
      showToast('Timetable synced from another tab.');
    });
  }

  renderResources();
  bindEvents();
  renderAll();
})();
