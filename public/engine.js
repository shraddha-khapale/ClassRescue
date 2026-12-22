(function (root, factory) {
  const data =
    typeof module === 'object' && module.exports
      ? require('./data.js')
      : root.ClassRescueData;
  const api = factory(data);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.ClassRescueEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Data) {
  'use strict';

  const {
    PERIODS,
    MIN_HOUR,
    MAX_HOUR,
    TEACHERS,
    ROOMS,
    BASE_TIMETABLE,
    formatPeriod,
    formatRoom,
    formatHour,
    getTeacherByName,
    getRoomByName,
    cloneTimetable,
  } = Data;

  const TEACHER_ORDER = ['Joshi', 'Kulkarni', 'Patil', 'Deshmukh'];

  const STOP_NAME_WORDS = new Set([
    'sir',
    'mam',
    'maam',
    'madam',
    'prof',
    'professor',
    'teacher',
    'faculty',
    'class',
    'room',
    'lab',
    'today',
    'tomorrow',
    'after',
    'post',
    'from',
    'before',
    'until',
    'till',
    'hello',
    'hi',
    'hey',
    'the',
    'this',
    'that',
    'a',
    'an',
    'our',
    'my',
    'all',
    'whole',
    'full',
    'entire',
    'not',
    'no',
    'on',
    'in',
    'is',
    'are',
    'was',
    'were',
    'will',
    'wont',
    'cant',
    'cannot',
    'down',
    'absent',
    'leave',
    'sick',
    'busy',
    'meeting',
    'unavailable',
    'broken',
    'working',
    'coming',
    'there',
    'here',
    'pcs',
    'pc',
    'projector',
    'ac',
    'power',
    'internet',
    'wifi',
    'system',
    'systems',
    'computer',
    'computers',
    'something',
    'everything',
    'nothing',
    'someone',
    'somebody',
    'nobody',
    'everyone',
    'anyone',
    'he',
    'she',
    'they',
    'it',
    'we',
    'you',
    'electricity',
    'network',
    'light',
    'lights',
    'fan',
    'fans',
    'board',
    'smartboard',
    'smart',
    'dsa',
    'dbms',
    'maths',
    'math',
    'lecture',
    'lectures',
    'classes',
    'session',
    'period',
    'periods',
    'slot',
    'slots',
    'timetable',
    'schedule',
    'college',
    'building',
    'floor',
    'hall',
    'auditorium',
  ]);

  function normalizeText(text) {
    return String(text || '')
      .replace(/[’‘]/g, "'")
      .replace(/[–—]/g, '-')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function to24Hour(raw) {
    const n = Number(raw);
    if (!Number.isFinite(n)) return null;
    if (n === 1) return 13;
    if (n >= 10 && n <= 13) return n;
    return null;
  }

  function parseTimeRange(text) {
    const lower = normalizeText(text).toLowerCase();

    // Whole day expressions
    if (
      /\b(today|whole\s+day|all\s+day|full\s+day|entire\s+day|for\s+the\s+day|morning|all\s+periods)\b/.test(
        lower
      )
    ) {
      // Check if an explicit sub-range like "today after 11" or "today 11-12" overrides it
      const explicitRange = parseExplicitTimeRange(lower);
      if (explicitRange) return explicitRange;
      return { from: MIN_HOUR, to: MAX_HOUR };
    }

    return parseExplicitTimeRange(lower);
  }

  function parseExplicitTimeRange(lower) {
    // Range: "10 to 11", "11-12", "12 pm to 1 pm", "10am-1pm"
    const rangeMatch = lower.match(
      /\b(10|11|12|13|1)\s*(?:am|pm)?\s*(?:to|-|through|thru)\s*(10|11|12|13|1)\s*(?:am|pm)?\b/
    );
    if (rangeMatch) {
      const from = to24Hour(rangeMatch[1]);
      const to = to24Hour(rangeMatch[2]);
      if (from !== null && to !== null && from < to && from >= MIN_HOUR && to <= MAX_HOUR) {
        return { from, to };
      }
      return { invalid: true, raw: rangeMatch[0] };
    }

    // "after 11", "post 11", "from 11", "starting 11", "11 onwards"
    const afterMatch =
      lower.match(/\b(?:after|post|from|starting(?:\s+at)?|since)\s+(10|11|12|13|1)\s*(?:am|pm)?\b/) ||
      lower.match(/\b(10|11|12|13|1)\s*(?:am|pm)?\s+onwards?\b/);
    if (afterMatch) {
      const from = to24Hour(afterMatch[1]);
      if (from !== null && from >= MIN_HOUR && from < MAX_HOUR) {
        return { from, to: MAX_HOUR };
      }
      return { invalid: true, raw: afterMatch[0] };
    }

    // "before 11", "until 12", "till 11", "up to 12"
    const beforeMatch = lower.match(
      /\b(?:before|until|till|up\s*to)\s+(10|11|12|13|1)\s*(?:am|pm)?\b/
    );
    if (beforeMatch) {
      const to = to24Hour(beforeMatch[1]);
      if (to !== null && to > MIN_HOUR && to <= MAX_HOUR) {
        return { from: MIN_HOUR, to };
      }
      return { invalid: true, raw: beforeMatch[0] };
    }

    // Single hour like "at 11" or "in 11"
    const atMatch = lower.match(/\b(?:at|for)\s+(10|11|12)\s*(?:am|pm)?\b/);
    if (atMatch) {
      const from = to24Hour(atMatch[1]);
      if (from !== null && from >= MIN_HOUR && from < MAX_HOUR) {
        return { from, to: from + 1 };
      }
    }

    // Detect obviously impossible hour ranges like "after 5" or "2 to 4" or "9 to 10"
    const badRange = lower.match(
      /\b(?:from|after|post|before|until|till|at)\s+(\d{1,2})\s*(?:am|pm)?\b|\b(\d{1,2})\s*(?:am|pm)?\s*(?:to|-)\s*(\d{1,2})\s*(?:am|pm)?\b/
    );
    if (badRange) {
      return { invalid: true, raw: badRange[0] };
    }

    return null;
  }

  function findKnownEntities(text) {
    const clean = normalizeText(text);
    const lower = clean.toLowerCase();
    const entities = [];
    const seen = new Set();

    // Teachers
    for (const teacher of TEACHERS) {
      const rx = new RegExp(`\\b${teacher.name.toLowerCase()}\\b`, 'i');
      if (rx.test(lower)) {
        const key = `teacher:${teacher.name}`;
        if (!seen.has(key)) {
          seen.add(key);
          entities.push({ type: 'teacher', name: teacher.name });
        }
      }
    }

    // Labs
    const labMatches = lower.matchAll(/\blab\s*([0-9]+)\b/g);
    for (const m of labMatches) {
      const room = getRoomByName(`Lab ${m[1]}`);
      if (room) {
        const key = `room:${room.name}`;
        if (!seen.has(key)) {
          seen.add(key);
          entities.push({ type: 'room', name: room.name });
        }
      }
    }

    // Rooms
    const roomMatches = lower.matchAll(/\b(?:room\s*)?(30[1-9]|31[0-9]|3[0-9]{2}|[1-9][0-9]{2})\b/g);
    for (const m of roomMatches) {
      const candidate = m[1];
      const room = getRoomByName(candidate);
      if (room) {
        const key = `room:${room.name}`;
        if (!seen.has(key)) {
          seen.add(key);
          entities.push({ type: 'room', name: room.name });
        }
      }
    }

    return entities;
  }

  function findUnknownEntity(text) {
    const clean = normalizeText(text);
    const lower = clean.toLowerCase();

    // Check unknown lab numbers like "Lab 3"
    const labMatches = lower.matchAll(/\blab\s*([0-9]+)\b/g);
    for (const m of labMatches) {
      if (!getRoomByName(`Lab ${m[1]}`)) {
        return { kind: 'room', raw: `Lab ${m[1]}` };
      }
    }

    // Check unknown room numbers like "Room 304" or "Room 201"
    const roomMatches = lower.matchAll(/\broom\s*([0-9]+[a-z]?)\b/gi);
    for (const m of roomMatches) {
      if (!getRoomByName(m[1])) {
        return { kind: 'room', raw: `Room ${m[1]}` };
      }
    }

    // Check "X sir", "X mam", "Prof. X", etc.
    const honorificAfter = clean.matchAll(
      /\b([A-Za-z][A-Za-z'-]{1,20})\s+(?:sir|mam|ma'am|madam|maam)\b/gi
    );
    for (const m of honorificAfter) {
      const word = m[1];
      if (!STOP_NAME_WORDS.has(word.toLowerCase()) && !getTeacherByName(word)) {
        return { kind: 'teacher', raw: word };
      }
    }

    const honorificBefore = clean.matchAll(
      /\b(?:prof(?:essor)?|mr|mrs|ms|dr)\.?\s+([A-Za-z][A-Za-z'-]{1,20})\b/gi
    );
    for (const m of honorificBefore) {
      const word = m[1];
      if (!STOP_NAME_WORDS.has(word.toLowerCase()) && !getTeacherByName(word)) {
        return { kind: 'teacher', raw: word };
      }
    }

    // Check "<Name> is absent / on leave / unavailable / won't come"
    const subjectPattern = clean.match(
      /^([A-Za-z][A-Za-z'-]{2,20})\s+(?:is\b|won't\b|will\s+not\b|can't\b|cannot\b|isn't\b)/i
    );
    if (subjectPattern) {
      const word = subjectPattern[1];
      if (!STOP_NAME_WORDS.has(word.toLowerCase()) && !getTeacherByName(word)) {
        return { kind: 'teacher', raw: word };
      }
    }

    return null;
  }

  function hasGenericLabMention(text) {
    const lower = normalizeText(text).toLowerCase();
    return /\blab\b/.test(lower) && !/\blab\s*\d+\b/.test(lower);
  }

  function hasGenericRoomMention(text) {
    const lower = normalizeText(text).toLowerCase();
    return /\b(room|classroom)\b/.test(lower) && !/\b(?:room\s*)?\d{3}\b/.test(lower);
  }

  function hasGenericPersonMention(text) {
    const lower = normalizeText(text).toLowerCase();
    return /\b(sir|mam|ma'am|madam|prof|professor|teacher|faculty)\b/.test(lower);
  }

  function validateParsedResult(raw) {
    const emptyFallback = {
      items: [],
      question:
        'What is unavailable today? Name a faculty member or room and the time (e.g. "Patil sir is on leave after 11").',
    };

    if (!raw || typeof raw !== 'object') {
      return emptyFallback;
    }

    const rawItems = Array.isArray(raw.items) ? raw.items : [];
    const rawQuestion = typeof raw.question === 'string' ? raw.question.trim() : '';

    if (rawItems.length === 0) {
      return {
        items: [],
        question: rawQuestion || emptyFallback.question,
      };
    }

    const validated = [];
    const seenKeys = new Set();

    for (const item of rawItems) {
      if (!item || typeof item !== 'object') continue;
      const type = String(item.type || '').toLowerCase();
      const from = Number(item.from);
      const to = Number(item.to);

      if (!Number.isInteger(from) || !Number.isInteger(to)) {
        return {
          items: [],
          question:
            'Please give a valid time between 10 am and 1 pm (e.g. today, after 11, or 11–12).',
        };
      }

      if (from < MIN_HOUR || to > MAX_HOUR || from >= to) {
        return {
          items: [],
          question: `That time (${from}–${to}) is outside today's timetable (10–1 pm). Please pick a time between 10 and 1 pm.`,
        };
      }

      if (type === 'teacher') {
        const teacher = getTeacherByName(item.name);
        if (!teacher) {
          const shown = String(item.name || '').trim() || 'That person';
          return {
            items: [],
            question: `${shown} is not in the timetable. Known faculty: ${TEACHERS.map((t) => t.name).join(', ')}.`,
          };
        }
        const key = `teacher:${teacher.name}:${from}:${to}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          validated.push({ type: 'teacher', name: teacher.name, from, to });
        }
      } else if (type === 'room') {
        const room = getRoomByName(item.name);
        if (!room) {
          const shown = String(item.name || '').trim() || 'That room';
          return {
            items: [],
            question: `${shown} is not in the timetable. Known rooms: ${ROOMS.map((r) => r.name).join(', ')}.`,
          };
        }
        const key = `room:${room.name}:${from}:${to}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          validated.push({ type: 'room', name: room.name, from, to });
        }
      } else {
        return emptyFallback;
      }
    }

    if (validated.length === 0) {
      return {
        items: [],
        question: rawQuestion || emptyFallback.question,
      };
    }

    return { items: validated, question: '' };
  }

  function keywordParse(message) {
    const clean = normalizeText(message);
    if (!clean) {
      return { items: [], question: '' };
    }

    const lower = clean.toLowerCase();

    // Greetings / non-disruption messages
    if (/^(hi|hello|hey|good\s+(morning|afternoon|evening)|thanks?|thank\s+you|ok|okay|help|test)[!.?]*$/.test(lower)) {
      return {
        items: [],
        question:
          'What is unavailable today? Tell me the faculty member or room and the time (e.g. "Patil sir is on leave after 11").',
      };
    }

    // Check explicit multi-clause messages split by "and", ";", or newline
    const clauses = clean
      .split(/\s*(?:;|\n|\band\b)\s*/i)
      .map((c) => c.trim())
      .filter(Boolean);

    if (clauses.length > 1) {
      const globalTime = parseTimeRange(clean);
      const multiItems = [];
      let allResolved = true;
      for (const clause of clauses) {
        const ents = findKnownEntities(clause);
        const time = parseTimeRange(clause) || globalTime;
        if (ents.length === 1 && time && !time.invalid) {
          multiItems.push({ ...ents[0], from: time.from, to: time.to });
        } else {
          allResolved = false;
        }
      }
      if (allResolved && multiItems.length > 1) {
        return validateParsedResult({ items: multiItems, question: '' });
      }
    }

    // Check unknown entities first (e.g. "Sharma sir is absent today", "Lab 3 is down")
    const knownEntities = findKnownEntities(clean);
    const unknown = findUnknownEntity(clean);
    if (unknown) {
      if (unknown.kind === 'teacher') {
        return {
          items: [],
          question: `${unknown.raw} is not in the timetable. Known faculty: ${TEACHERS.map((t) => t.name).join(', ')}.`,
        };
      }
      return {
        items: [],
        question: `${unknown.raw} is not in the timetable. Known rooms: ${ROOMS.map((r) => r.name).join(', ')}.`,
      };
    }

    const time = parseTimeRange(clean);
    if (time && time.invalid) {
      return {
        items: [],
        question: `That time (${time.raw}) is outside today's timetable (10–1 pm). Please give a time between 10 and 1 pm.`,
      };
    }

    // Generic lab / room without number
    if (knownEntities.length === 0) {
      if (hasGenericLabMention(clean)) {
        if (time) {
          return {
            items: [],
            question: 'Which lab is unavailable (Lab 1 or Lab 2)?',
          };
        }
        return {
          items: [],
          question: 'Which lab is unavailable (Lab 1 or Lab 2), and for what time?',
        };
      }
      if (hasGenericRoomMention(clean)) {
        if (time) {
          return {
            items: [],
            question: 'Which room is unavailable (301, 302, or 303)?',
          };
        }
        return {
          items: [],
          question: 'Which room is unavailable (301, 302, or 303), and for what time?',
        };
      }
      if (hasGenericPersonMention(clean)) {
        if (time) {
          return {
            items: [],
            question: `Who is unavailable? (${TEACHERS.map((t) => t.name).join(', ')})`,
          };
        }
        return {
          items: [],
          question: `Who is unavailable, and from what time? (Known faculty: ${TEACHERS.map((t) => t.name).join(', ')})`,
        };
      }
      return {
        items: [],
        question:
          'What is unavailable today? Tell me the faculty member or room and the time (e.g. "Patil sir is on leave after 11").',
      };
    }

    // Known entity found, missing time
    if (!time) {
      const names = knownEntities
        .map((e) => (e.type === 'room' ? formatRoom(e.name) : e.name))
        .join(' and ');
      return {
        items: [],
        question: `From what time is ${names} unavailable? (e.g. today, after 11, or 11–12)`,
      };
    }

    const items = knownEntities.map((e) => ({
      type: e.type,
      name: e.name,
      from: time.from,
      to: time.to,
    }));

    return validateParsedResult({ items, question: '' });
  }

  function isUnavailable(disruptions, type, name, periodStart) {
    return disruptions.some(
      (d) =>
        d.type === type &&
        d.name.toLowerCase() === String(name).toLowerCase() &&
        periodStart >= d.from &&
        periodStart < d.to
    );
  }

  function getTeacherMeta(name) {
    return TEACHERS.find((t) => t.name === name) || null;
  }

  function getRoomMeta(name) {
    return ROOMS.find((r) => r.name === name) || null;
  }

  function isTeacherListedFree(teacherName, periodStart) {
    const meta = getTeacherMeta(teacherName);
    return Boolean(meta && meta.freePeriods.includes(periodStart));
  }

  function isRoomListedFree(roomName, periodStart) {
    const meta = getRoomMeta(roomName);
    return Boolean(meta && meta.freePeriods.includes(periodStart));
  }

  function teacherPriority(name) {
    const idx = TEACHER_ORDER.indexOf(name);
    return idx === -1 ? 99 : idx;
  }

  function roomPriority(name) {
    const idx = ROOMS.findIndex((r) => r.name === name);
    return idx === -1 ? 99 : idx;
  }

  function formatDisruptionReason(disruptions, type, name, periodStart) {
    const match = disruptions.find(
      (d) =>
        d.type === type &&
        d.name.toLowerCase() === String(name).toLowerCase() &&
        periodStart >= d.from &&
        periodStart < d.to
    );
    const label = type === 'room' ? formatRoom(name) : name;
    if (!match) return `${label} is unavailable`;
    return `${label} is unavailable ${formatPeriod(match.from, match.to)}`;
  }

  function hasDifferentAssignment(a, b) {
    return (
      a.start !== b.start ||
      a.end !== b.end ||
      a.faculty !== b.faculty ||
      a.room !== b.room
    );
  }

  function getBaseEntry(id) {
    return BASE_TIMETABLE.find((b) => b.id === id) || null;
  }

  function buildBusyMaps(entries, excludeId) {
    const busyTeacher = new Map();
    const busyRoom = new Map();
    const busyClass = new Map();

    for (const p of PERIODS) {
      busyTeacher.set(p, new Set());
      busyRoom.set(p, new Set());
      busyClass.set(p, new Set());
    }

    for (const entry of entries) {
      if (entry.id === excludeId) continue;
      if (entry.status === 'not_fixed') continue;
      const p = entry.start;
      if (!busyTeacher.has(p)) continue;
      busyTeacher.get(p).add(entry.faculty);
      busyRoom.get(p).add(entry.room);
      busyClass.get(p).add(entry.className);
    }

    return { busyTeacher, busyRoom, busyClass };
  }

  function isTeacherEligibleForEntry(teacherName, targetPeriod, entry, baseEntry, currentEntry, busyTeacher, disruptions) {
    if (isUnavailable(disruptions, 'teacher', teacherName, targetPeriod)) {
      return { ok: false };
    }
    if (busyTeacher.get(targetPeriod).has(teacherName)) {
      return { ok: false };
    }

    // Rule 4: Keeping the teacher already assigned to this exact slot (period) does not require a listed free period.
    const isAlreadyAssignedHere =
      (currentEntry.start === targetPeriod && currentEntry.faculty === teacherName) ||
      (baseEntry.start === targetPeriod && baseEntry.faculty === teacherName);

    if (isAlreadyAssignedHere) {
      return { ok: true, isListedFree: false, keptCurrent: true };
    }

    if (isTeacherListedFree(teacherName, targetPeriod)) {
      return { ok: true, isListedFree: true, keptCurrent: false };
    }

    return { ok: false };
  }

  function isRoomEligibleForEntry(roomName, targetPeriod, entry, baseEntry, currentEntry, busyRoom, disruptions) {
    const roomMeta = getRoomMeta(roomName);
    if (!roomMeta) return { ok: false };

    // Rule 5: Labs need a lab; theory classes need a classroom.
    const requiredType = entry.kind === 'lab' ? 'lab' : 'classroom';
    if (roomMeta.type !== requiredType) return { ok: false };

    if (isUnavailable(disruptions, 'room', roomName, targetPeriod)) {
      return { ok: false };
    }
    if (busyRoom.get(targetPeriod).has(roomName)) {
      return { ok: false };
    }

    const isAlreadyAssignedHere =
      (currentEntry.start === targetPeriod && currentEntry.room === roomName) ||
      (baseEntry.start === targetPeriod && baseEntry.room === roomName);

    if (isAlreadyAssignedHere) {
      return { ok: true, isListedFree: false, keptCurrent: true };
    }

    if (isRoomListedFree(roomName, targetPeriod)) {
      return { ok: true, isListedFree: true, keptCurrent: false };
    }

    return { ok: false };
  }

  function findBestFixForEntry(entry, workingEntries, disruptions) {
    const baseEntry = getBaseEntry(entry.id);
    const { busyTeacher, busyRoom, busyClass } = buildBusyMaps(workingEntries, entry.id);

    const periodOrder = [
      entry.start,
      ...PERIODS.filter((p) => p !== entry.start),
    ];

    const rejectedPeriodNotes = [];

    for (const targetPeriod of periodOrder) {
      const isSamePeriod = targetPeriod === entry.start;

      if (busyClass.get(targetPeriod).has(entry.className)) {
        if (!isSamePeriod) {
          rejectedPeriodNotes.push(
            `${formatPeriod(targetPeriod, targetPeriod + 1)} (${entry.className} already has a class)`
          );
        }
        continue;
      }

      // Build candidate teachers ordered:
      // 1. Keep current teacher if eligible (minimal disruption)
      // 2. Keep base teacher if eligible
      // 3. Regular on-campus faculty before reserve faculty (TEACHER_ORDER)
      const teacherCandidates = [];
      const candidateTeacherNames = [
        entry.faculty,
        baseEntry.faculty,
        ...TEACHER_ORDER,
      ].filter((v, i, arr) => arr.indexOf(v) === i);

      for (const tName of candidateTeacherNames) {
        const res = isTeacherEligibleForEntry(
          tName,
          targetPeriod,
          entry,
          baseEntry,
          entry,
          busyTeacher,
          disruptions
        );
        if (res.ok) {
          teacherCandidates.push({
            name: tName,
            score:
              tName === entry.faculty
                ? 0
                : tName === baseEntry.faculty
                  ? 1
                  : 10 + teacherPriority(tName),
            isListedFree: res.isListedFree,
            keptCurrent: res.keptCurrent,
          });
        }
      }
      teacherCandidates.sort((a, b) => a.score - b.score);

      // Build candidate rooms ordered:
      // 1. Keep current room if eligible
      // 2. Keep base room if eligible
      // 3. Free rooms in list order
      const roomCandidates = [];
      const candidateRoomNames = [
        entry.room,
        baseEntry.room,
        ...ROOMS.map((r) => r.name),
      ].filter((v, i, arr) => arr.indexOf(v) === i);

      for (const rName of candidateRoomNames) {
        const res = isRoomEligibleForEntry(
          rName,
          targetPeriod,
          entry,
          baseEntry,
          entry,
          busyRoom,
          disruptions
        );
        if (res.ok) {
          roomCandidates.push({
            name: rName,
            score:
              rName === entry.room
                ? 0
                : rName === baseEntry.room
                  ? 1
                  : 10 + roomPriority(rName),
            isListedFree: res.isListedFree,
            keptCurrent: res.keptCurrent,
          });
        }
      }
      roomCandidates.sort((a, b) => a.score - b.score);

      if (teacherCandidates.length === 0 || roomCandidates.length === 0) {
        if (isSamePeriod) {
          if (teacherCandidates.length === 0) {
            rejectedPeriodNotes.push(
              `same period ${formatPeriod(targetPeriod, targetPeriod + 1)} (no free teacher)`
            );
          } else {
            const need = entry.kind === 'lab' ? 'lab' : 'classroom';
            rejectedPeriodNotes.push(
              `same period ${formatPeriod(targetPeriod, targetPeriod + 1)} (no free ${need})`
            );
          }
        } else {
          if (teacherCandidates.length === 0 && roomCandidates.length === 0) {
            rejectedPeriodNotes.push(
              `${formatPeriod(targetPeriod, targetPeriod + 1)} (no free teacher or ${entry.kind === 'lab' ? 'lab' : 'classroom'})`
            );
          } else if (teacherCandidates.length === 0) {
            rejectedPeriodNotes.push(
              `${formatPeriod(targetPeriod, targetPeriod + 1)} (no free teacher)`
            );
          } else {
            rejectedPeriodNotes.push(
              `${formatPeriod(targetPeriod, targetPeriod + 1)} (no free ${entry.kind === 'lab' ? 'lab' : 'classroom'})`
            );
          }
        }
        continue;
      }

      const chosenTeacher = teacherCandidates[0];
      const chosenRoom = roomCandidates[0];

      return {
        found: true,
        start: targetPeriod,
        end: targetPeriod + 1,
        faculty: chosenTeacher.name,
        room: chosenRoom.name,
        teacherInfo: chosenTeacher,
        roomInfo: chosenRoom,
        movedPeriod: !isSamePeriod,
        rejectedPeriodNotes,
      };
    }

    return {
      found: false,
      rejectedPeriodNotes,
    };
  }

  function buildSuccessReason(oldEntry, fix, disruptions, problemText, brokeEarlierFix) {
    const parts = [];
    const newPeriodLabel = formatPeriod(fix.start, fix.end);
    const oldPeriodLabel = formatPeriod(oldEntry.start, oldEntry.end);

    if (brokeEarlierFix) {
      parts.push(`Earlier fix broken: ${problemText}.`);
    } else {
      parts.push(`${problemText}.`);
    }

    if (fix.movedPeriod) {
      const needType = oldEntry.kind === 'lab' ? 'lab' : 'classroom';
      parts.push(
        `No valid ${needType}/teacher combo remained at ${oldPeriodLabel}.`
      );
      const reasons = [`${oldEntry.className} is free at ${newPeriodLabel}`];
      if (fix.teacherInfo.isListedFree) {
        reasons.push(`${fix.faculty} has a listed free period at ${newPeriodLabel}`);
      } else {
        reasons.push(`${fix.faculty} is available at ${newPeriodLabel}`);
      }
      if (fix.roomInfo.isListedFree) {
        reasons.push(`${formatRoom(fix.room)} is listed free at ${newPeriodLabel}`);
      } else {
        reasons.push(`${formatRoom(fix.room)} stays free at ${newPeriodLabel}`);
      }
      parts.push(`Moved to ${newPeriodLabel} because ${reasons.join(', ')}.`);
    } else {
      const teacherChanged = fix.faculty !== oldEntry.faculty;
      const roomChanged = fix.room !== oldEntry.room;
      const reasons = [];

      if (teacherChanged) {
        reasons.push(`${fix.faculty} has a listed free period at ${newPeriodLabel}`);
      } else {
        reasons.push(`${fix.faculty} remains available`);
      }

      if (roomChanged) {
        reasons.push(`${formatRoom(fix.room)} is listed free at ${newPeriodLabel}`);
      } else {
        reasons.push(`${formatRoom(fix.room)} remains free`);
      }

      reasons.push(`no clash with other classes`);
      parts.push(`Kept at ${newPeriodLabel}: ${reasons.join(', ')}.`);
    }

    return parts.join(' ');
  }

  function buildUnfixedReason(oldEntry, problemText, rejectedPeriodNotes, brokeEarlierFix) {
    const prefix = brokeEarlierFix
      ? `Earlier fix no longer works: ${problemText}.`
      : `${problemText}.`;
    const details =
      rejectedPeriodNotes.length > 0
        ? ` Checked ${rejectedPeriodNotes.join('; ')}.`
        : '';
    return `${prefix}${details} Needs a manual decision.`;
  }

  function checkClashes(entries, disruptions = []) {
    const clashes = [];
    const seenTeacher = new Map();
    const seenRoom = new Map();
    const seenClass = new Map();

    for (const entry of entries) {
      if (entry.status === 'not_fixed') continue;
      const p = entry.start;
      const periodLabel = formatPeriod(entry.start, entry.end);

      // Teacher double booking
      const tKey = `${p}:${entry.faculty}`;
      if (seenTeacher.has(tKey)) {
        clashes.push(
          `Teacher clash: ${entry.faculty} is booked twice at ${periodLabel} (${seenTeacher.get(tKey)} and ${entry.className} ${entry.subject}).`
        );
      } else {
        seenTeacher.set(tKey, `${entry.className} ${entry.subject}`);
      }

      // Room double booking
      const rKey = `${p}:${entry.room}`;
      if (seenRoom.has(rKey)) {
        clashes.push(
          `Room clash: ${formatRoom(entry.room)} is booked twice at ${periodLabel} (${seenRoom.get(rKey)} and ${entry.className} ${entry.subject}).`
        );
      } else {
        seenRoom.set(rKey, `${entry.className} ${entry.subject}`);
      }

      // Class double booking
      const cKey = `${p}:${entry.className}`;
      if (seenClass.has(cKey)) {
        clashes.push(
          `Class clash: ${entry.className} has two classes at ${periodLabel} (${seenClass.get(cKey)} and ${entry.subject}).`
        );
      } else {
        seenClass.set(cKey, entry.subject);
      }

      // Room type rule
      const roomMeta = getRoomMeta(entry.room);
      const expectedType = entry.kind === 'lab' ? 'lab' : 'classroom';
      if (!roomMeta || roomMeta.type !== expectedType) {
        clashes.push(
          `Room type clash: ${entry.className} ${entry.subject} requires a ${expectedType}, not ${formatRoom(entry.room)}.`
        );
      }

      // Disruption violation
      if (isUnavailable(disruptions, 'teacher', entry.faculty, p)) {
        clashes.push(
          `Disruption conflict: ${entry.faculty} is unavailable at ${periodLabel} (${entry.className} ${entry.subject}).`
        );
      }
      if (isUnavailable(disruptions, 'room', entry.room, p)) {
        clashes.push(
          `Disruption conflict: ${formatRoom(entry.room)} is unavailable at ${periodLabel} (${entry.className} ${entry.subject}).`
        );
      }

      // Free-period rule for newly changed bookings compared to base timetable
      const base = getBaseEntry(entry.id);
      if (base) {
        const facultyChangedOrMoved =
          entry.faculty !== base.faculty || entry.start !== base.start;
        if (facultyChangedOrMoved && !isTeacherListedFree(entry.faculty, p)) {
          clashes.push(
            `Rule conflict: ${entry.faculty} does not have a listed free period at ${periodLabel}.`
          );
        }
        const roomChangedOrMoved =
          entry.room !== base.room || entry.start !== base.start;
        if (roomChangedOrMoved && !isRoomListedFree(entry.room, p)) {
          clashes.push(
            `Rule conflict: ${formatRoom(entry.room)} is not listed free at ${periodLabel}.`
          );
        }
      }
    }

    return {
      ok: clashes.length === 0,
      clashes,
    };
  }

  function mergeDisruptions(existing, incoming) {
    const merged = (existing || []).map((d) => ({ ...d }));
    for (const item of incoming || []) {
      const exists = merged.some(
        (d) =>
          d.type === item.type &&
          d.name === item.name &&
          d.from === item.from &&
          d.to === item.to
      );
      if (!exists) {
        merged.push({ ...item });
      }
    }
    return merged;
  }

  function buildNotice(changes, classFilter) {
    const filtered = classFilter
      ? (changes || []).filter((c) => c.className === classFilter)
      : changes || [];

    if (filtered.length === 0) return '';

    const lines = ['Timetable update for today'];
    for (const change of filtered) {
      const after = change.after;
      if (change.status === 'not_fixed') {
        lines.push(
          `${change.className} ${change.subject}, ${formatPeriod(change.before.start, change.before.end)}: Needs a manual decision. Please wait for the coordinator's update.`
        );
      } else if (after.start !== change.before.start) {
        lines.push(
          `${change.className} ${change.subject} moved to ${formatPeriod(after.start, after.end)}: ${after.faculty} will take the class in ${formatRoom(after.room)}.`
        );
      } else {
        lines.push(
          `${change.className} ${change.subject}, ${formatPeriod(after.start, after.end)}: ${after.faculty} will take the class in ${formatRoom(after.room)}.`
        );
      }
    }
    return lines.join('\n');
  }

  function sortTimetable(entries) {
    return [...entries].sort((a, b) => {
      if (a.start !== b.start) return a.start - b.start;
      return a.className.localeCompare(b.className);
    });
  }

  function resolveTimetable(currentTimetable, existingDisruptions, newItems) {
    const combinedDisruptions = mergeDisruptions(existingDisruptions, newItems);
    const workingEntries = cloneTimetable(currentTimetable).map((e) => ({
      ...e,
      status: e.status || 'ok',
    }));

    // Detect every class broken by the combined disruptions
    const affectedIndices = [];
    for (let i = 0; i < workingEntries.length; i += 1) {
      const entry = workingEntries[i];
      const teacherBad = isUnavailable(
        combinedDisruptions,
        'teacher',
        entry.faculty,
        entry.start
      );
      const roomBad = isUnavailable(
        combinedDisruptions,
        'room',
        entry.room,
        entry.start
      );
      // Also retry any class previously marked not_fixed in case something changed
      if (teacherBad || roomBad || entry.status === 'not_fixed') {
        affectedIndices.push({ index: i, teacherBad, roomBad });
      }
    }

    const changes = [];
    const repairedEarlierFixes = [];

    for (const item of affectedIndices) {
      const idx = item.index;
      const oldEntry = { ...workingEntries[idx] };
      const baseEntry = getBaseEntry(oldEntry.id);
      const wasModifiedBefore =
        baseEntry &&
        (hasDifferentAssignment(oldEntry, baseEntry) || oldEntry.status === 'not_fixed');

      const problems = [];
      if (item.teacherBad) {
        problems.push(
          formatDisruptionReason(
            combinedDisruptions,
            'teacher',
            oldEntry.faculty,
            oldEntry.start
          )
        );
      }
      if (item.roomBad) {
        problems.push(
          formatDisruptionReason(
            combinedDisruptions,
            'room',
            oldEntry.room,
            oldEntry.start
          )
        );
      }
      const problemText =
        problems.length > 0
          ? problems.join(' and ')
          : `${oldEntry.className} ${oldEntry.subject} had no valid slot`;

      const fix = findBestFixForEntry(oldEntry, workingEntries, combinedDisruptions);

      if (fix.found) {
        const updated = {
          ...oldEntry,
          start: fix.start,
          end: fix.end,
          faculty: fix.faculty,
          room: fix.room,
          status: 'changed',
          reason: buildSuccessReason(
            oldEntry,
            fix,
            combinedDisruptions,
            problemText,
            wasModifiedBefore
          ),
          prevStart: baseEntry.start,
          prevEnd: baseEntry.end,
          prevFaculty: baseEntry.faculty,
          prevRoom: baseEntry.room,
          brokeEarlierFix: Boolean(wasModifiedBefore),
        };
        workingEntries[idx] = updated;

        if (wasModifiedBefore) {
          repairedEarlierFixes.push(`${oldEntry.className} ${oldEntry.subject}`);
        }

        changes.push({
          id: oldEntry.id,
          className: oldEntry.className,
          subject: oldEntry.subject,
          status: 'changed',
          brokeEarlierFix: Boolean(wasModifiedBefore),
          before: {
            start: oldEntry.start,
            end: oldEntry.end,
            faculty: oldEntry.faculty,
            room: oldEntry.room,
          },
          base: {
            start: baseEntry.start,
            end: baseEntry.end,
            faculty: baseEntry.faculty,
            room: baseEntry.room,
          },
          after: {
            start: updated.start,
            end: updated.end,
            faculty: updated.faculty,
            room: updated.room,
          },
          reason: updated.reason,
        });
      } else {
        const updated = {
          ...oldEntry,
          status: 'not_fixed',
          reason: buildUnfixedReason(
            oldEntry,
            problemText,
            fix.rejectedPeriodNotes,
            wasModifiedBefore
          ),
          prevStart: baseEntry.start,
          prevEnd: baseEntry.end,
          prevFaculty: baseEntry.faculty,
          prevRoom: baseEntry.room,
          brokeEarlierFix: Boolean(wasModifiedBefore),
        };
        workingEntries[idx] = updated;

        if (wasModifiedBefore) {
          repairedEarlierFixes.push(`${oldEntry.className} ${oldEntry.subject}`);
        }

        changes.push({
          id: oldEntry.id,
          className: oldEntry.className,
          subject: oldEntry.subject,
          status: 'not_fixed',
          brokeEarlierFix: Boolean(wasModifiedBefore),
          before: {
            start: oldEntry.start,
            end: oldEntry.end,
            faculty: oldEntry.faculty,
            room: oldEntry.room,
          },
          base: {
            start: baseEntry.start,
            end: baseEntry.end,
            faculty: baseEntry.faculty,
            room: baseEntry.room,
          },
          after: {
            start: updated.start,
            end: updated.end,
            faculty: updated.faculty,
            room: updated.room,
          },
          reason: updated.reason,
        });
      }
    }

    const sortedTimetable = sortTimetable(workingEntries);
    const clashCheck = checkClashes(sortedTimetable, combinedDisruptions);
    const notice = buildNotice(changes);

    return {
      timetable: sortedTimetable,
      disruptions: combinedDisruptions,
      newItems: newItems.map((d) => ({ ...d })),
      changes,
      repairedEarlierFixes,
      clashCheck,
      notice,
    };
  }

  function formatDisruptionLabel(item) {
    const who = item.type === 'room' ? formatRoom(item.name) : item.name;
    return `${who} unavailable ${formatPeriod(item.from, item.to)}`;
  }

  function isSameTimeRange(a, b) {
    return a.from === b.from && a.to === b.to;
  }

  return {
    keywordParse,
    validateParsedResult,
    resolveTimetable,
    checkClashes,
    buildNotice,
    mergeDisruptions,
    sortTimetable,
    formatDisruptionLabel,
    isSameTimeRange,
    formatHour,
  };
});
