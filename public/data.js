(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.ClassRescueData = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // 24-hour slot start hours: 10 => 10–11, 11 => 11–12, 12 => 12–13 (1 pm)
  const PERIODS = [10, 11, 12];
  const MIN_HOUR = 10;
  const MAX_HOUR = 13;

  const CLASSES = ['SY-A', 'SY-B'];

  const TEACHERS = [
    { name: 'Patil', role: 'regular', freePeriods: [] },
    { name: 'Kulkarni', role: 'regular', freePeriods: [12] },
    { name: 'Joshi', role: 'regular', freePeriods: [10, 11] },
    { name: 'Deshmukh', role: 'reserve', freePeriods: [11, 12] },
  ];

  const ROOMS = [
    { name: '301', type: 'classroom', freePeriods: [] },
    { name: '302', type: 'classroom', freePeriods: [] },
    { name: '303', type: 'classroom', freePeriods: [10, 11, 12] },
    { name: 'Lab 1', type: 'lab', freePeriods: [12] },
    { name: 'Lab 2', type: 'lab', freePeriods: [] },
  ];

  const BASE_TIMETABLE = [
    {
      id: 'sya-dsa',
      start: 10,
      end: 11,
      className: 'SY-A',
      subject: 'DSA',
      kind: 'theory',
      faculty: 'Patil',
      room: '301',
    },
    {
      id: 'sya-dbms-lab',
      start: 11,
      end: 12,
      className: 'SY-A',
      subject: 'DBMS Lab',
      kind: 'lab',
      faculty: 'Kulkarni',
      room: 'Lab 2',
    },
    {
      id: 'syb-dsa',
      start: 11,
      end: 12,
      className: 'SY-B',
      subject: 'DSA',
      kind: 'theory',
      faculty: 'Patil',
      room: '302',
    },
    {
      id: 'syb-maths',
      start: 12,
      end: 13,
      className: 'SY-B',
      subject: 'Maths',
      kind: 'theory',
      faculty: 'Joshi',
      room: '302',
    },
  ];

  function formatHour(hour) {
    if (hour === 13) return '1';
    if (hour > 13) return String(hour - 12);
    return String(hour);
  }

  function formatHourAmPm(hour) {
    if (hour === 12) return '12 pm';
    if (hour > 12) return `${hour - 12} pm`;
    return `${hour} am`;
  }

  function formatPeriod(start, end) {
    const resolvedEnd = typeof end === 'number' ? end : start + 1;
    return `${formatHour(start)}–${formatHour(resolvedEnd)}`;
  }

  function formatRoom(room) {
    if (!room) return '';
    return room.startsWith('Lab') ? room : `Room ${room}`;
  }

  function formatRangeList(periods) {
    if (!periods || periods.length === 0) return 'None listed';
    const sorted = [...periods].sort((a, b) => a - b);
    const ranges = [];
    let start = sorted[0];
    let prev = sorted[0];
    for (let i = 1; i < sorted.length; i += 1) {
      if (sorted[i] === prev + 1) {
        prev = sorted[i];
      } else {
        ranges.push([start, prev + 1]);
        start = sorted[i];
        prev = sorted[i];
      }
    }
    ranges.push([start, prev + 1]);
    return ranges.map(([s, e]) => formatPeriod(s, e)).join(', ');
  }

  function cloneTimetable(entries) {
    return (entries || BASE_TIMETABLE).map((entry) => ({ ...entry }));
  }

  function getTeacherByName(name) {
    if (!name) return null;
    const lower = String(name).trim().toLowerCase();
    return TEACHERS.find((t) => t.name.toLowerCase() === lower) || null;
  }

  function getRoomByName(name) {
    if (!name) return null;
    const clean = String(name)
      .trim()
      .replace(/^room\s+/i, '')
      .replace(/\s+/g, ' ')
      .toLowerCase();
    return ROOMS.find((r) => r.name.toLowerCase() === clean) || null;
  }

  return {
    PERIODS,
    MIN_HOUR,
    MAX_HOUR,
    CLASSES,
    TEACHERS,
    ROOMS,
    BASE_TIMETABLE,
    formatHour,
    formatHourAmPm,
    formatPeriod,
    formatRoom,
    formatRangeList,
    cloneTimetable,
    getTeacherByName,
    getRoomByName,
  };
});
