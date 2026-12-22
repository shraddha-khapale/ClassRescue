const TEACHERS = ['Patil', 'Kulkarni', 'Joshi', 'Deshmukh'];
const ROOMS = ['301', '302', '303', 'Lab 1', 'Lab 2'];
const MIN_HOUR = 10;
const MAX_HOUR = 13;

function normalizeRoom(name) {
  const clean = String(name || '')
    .trim()
    .replace(/^room\s+/i, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
  return ROOMS.find((r) => r.toLowerCase() === clean) || null;
}

function normalizeTeacher(name) {
  const clean = String(name || '').trim().toLowerCase();
  return TEACHERS.find((t) => t.toLowerCase() === clean) || null;
}

function validateOutput(raw) {
  if (!raw || typeof raw !== 'object') {
    return {
      items: [],
      question:
        'What is unavailable today? Tell me the faculty member or room and the time.',
    };
  }
  const items = Array.isArray(raw.items) ? raw.items : [];
  const question = typeof raw.question === 'string' ? raw.question.trim() : '';

  if (items.length === 0) {
    return {
      items: [],
      question:
        question ||
        'What is unavailable today? Tell me the faculty member or room and the time.',
    };
  }

  const valid = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const type = String(item.type || '').toLowerCase();
    const from = Number(item.from);
    const to = Number(item.to);

    if (!Number.isInteger(from) || !Number.isInteger(to) || from < MIN_HOUR || to > MAX_HOUR || from >= to) {
      return {
        items: [],
        question: 'Please give a valid time between 10 am and 1 pm (e.g. today, after 11, or 11–12).',
      };
    }

    if (type === 'teacher') {
      const teacher = normalizeTeacher(item.name);
      if (!teacher) {
        return {
          items: [],
          question: `${String(item.name || 'That person').trim()} is not in the timetable. Known faculty: ${TEACHERS.join(', ')}.`,
        };
      }
      valid.push({ type: 'teacher', name: teacher, from, to });
    } else if (type === 'room') {
      const room = normalizeRoom(item.name);
      if (!room) {
        return {
          items: [],
          question: `${String(item.name || 'That room').trim()} is not in the timetable. Known rooms: ${ROOMS.join(', ')}.`,
        };
      }
      valid.push({ type: 'room', name: room, from, to });
    }
  }

  if (valid.length === 0) {
    return {
      items: [],
      question:
        question ||
        'What is unavailable today? Tell me the faculty member or room and the time.',
    };
  }

  return { items: valid, question: '' };
}

function buildSystemPrompt() {
  return `You extract timetable disruptions into strict JSON only. No markdown, no extra text.

Valid teachers: Patil, Kulkarni, Joshi, Deshmukh
Valid rooms: 301, 302, 303, Lab 1, Lab 2
Valid 24-hour slot bounds: 10 to 13 (10=10am, 11=11am, 12=12pm, 13=1pm).
Only allowed output JSON shape:
{"items":[{"type":"teacher","name":"Patil","from":11,"to":13}],"question":""}

Rules:
- type must be "teacher" or "room".
- For rooms like "Room 302", output name as "302". For labs, output "Lab 1" or "Lab 2".
- "after 11", "post 11", "from 11", "11 onwards" => from:11, to:13.
- "after 12", "post 12", "from 12" => from:12, to:13.
- "today", "whole day", "all day", "full day" => from:10, to:13.
- "before 11", "until 11", "till 11" => from:10, to:11.
- "11-12" or "11 to 12" => from:11, to:12.
- "12-1" or "12 to 1" => from:12, to:13.
- If the person or room is NOT in the valid lists, return items:[] and one short question explaining it is not in the timetable and listing valid options.
- If the person, room, or time is missing or ambiguous (e.g. "Sir is not coming", "Patil is on leave", "The lab is not working", "hello"), return items:[] and ask ONE short clarifying question.
- Do not invent people, rooms, or times. Reject impossible times outside 10..13.`;
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export default async function handler(req) {
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed', fallback: true }, 405);
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return jsonResponse(
      { error: 'GEMINI_API_KEY not configured', fallback: true },
      503
    );
  }

  let payload;
  try {
    payload = await req.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON body', fallback: true }, 400);
  }

  const message = String(payload?.message || '').trim();
  if (!message) {
    return jsonResponse({ items: [], question: '', source: 'gemini' }, 200);
  }

  if (message.length > 500) {
    return jsonResponse(
      { items: [], question: 'Please keep the message under 500 characters.', source: 'gemini' },
      200
    );
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key=${encodeURIComponent(apiKey)}`;

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: buildSystemPrompt() }],
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: message }],
          },
        ],
        generationConfig: {
          temperature: 0,
          responseMimeType: 'application/json',
        },
      }),
    });

    if (!res.ok) {
      return jsonResponse(
        { error: `Gemini API returned ${res.status}`, fallback: true },
        502
      );
    }

    const data = await res.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const cleaned = rawText
      .trim()
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    let parsed;
    try {
      parsed = JSON.parse(cleaned);
    } catch {
      return jsonResponse(
        { error: 'Invalid JSON from Gemini', fallback: true },
        502
      );
    }

    const validated = validateOutput(parsed);
    return jsonResponse({ ...validated, source: 'gemini' }, 200);
  } catch (err) {
    return jsonResponse(
      { error: err?.message || 'Gemini request failed', fallback: true },
      502
    );
  }
}
