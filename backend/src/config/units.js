const ACADEMIC_UNITS = [
  'CSE',
  'AIDS',
  'AIML',
  'BioTech',
  'MECH',
  'CCE',
  'ECE',
  'VLSI',
  'CSBS'
];

const NON_ACADEMIC_UNITS = [
  'Library',
  'Accounting',
  'Admin Office'
];

const UNITS = [
  ...ACADEMIC_UNITS.map(name => ({ name, type: 'academic', hasHod: true })),
  ...NON_ACADEMIC_UNITS.map(name => ({ name, type: 'non-academic', hasHod: false }))
];

const UNIT_NAMES = UNITS.map(u => u.name);
const ACADEMIC_SET = new Set(ACADEMIC_UNITS);
const UNIT_MAP = new Map(UNITS.map(u => [u.name, u]));

function isValidUnit(name) {
  return typeof name === 'string' && UNIT_MAP.has(name);
}

function isAcademicUnit(name) {
  return typeof name === 'string' && ACADEMIC_SET.has(name);
}

function unitHasHod(name) {
  return typeof name === 'string' && UNIT_MAP.get(name)?.hasHod === true;
}

module.exports = {
  UNITS,
  UNIT_NAMES,
  ACADEMIC_UNITS,
  NON_ACADEMIC_UNITS,
  isValidUnit,
  isAcademicUnit,
  unitHasHod
};
