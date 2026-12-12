const { isConnected } = require('../config/db');
const Counter = require('../models/Counter');
const Indent = require('../models/Indent');
const { mem } = require('../services/store');

// Generates human-friendly sequential indent numbers like IND-2026-000101
let memCounter = 100;

function getMaxIndentSuffix(indents) {
  let max = 100;
  if (!Array.isArray(indents)) return max;
  for (const ind of indents) {
    const match = typeof ind?.indentNo === 'string' && ind.indentNo.match(/^IND-\d{4}-(\d+)$/);
    if (match) {
      const num = parseInt(match[1], 10);
      if (Number.isFinite(num) && num > max) {
        max = num;
      }
    }
  }
  return max;
}

function resetIndentCounter(val = 100) {
  memCounter = val;
}

async function seedMongoCounterIfNeeded(counterId = 'indentNo') {
  const existing = await Counter.findById(counterId).lean();
  if (existing) return;

  const existingIndents = await Indent.find({ indentNo: /^IND-\d{4}-\d+$/ })
    .select('indentNo')
    .lean();
  const maxSeq = getMaxIndentSuffix(existingIndents);

  await Counter.updateOne(
    { _id: counterId },
    { $setOnInsert: { seq: maxSeq } },
    { upsert: true }
  );
}

async function resyncMongoCounter(counterId = 'indentNo') {
  const existingIndents = await Indent.find({ indentNo: /^IND-\d{4}-\d+$/ })
    .select('indentNo')
    .lean();
  const maxSeq = getMaxIndentSuffix(existingIndents);
  await Counter.findOneAndUpdate(
    { _id: counterId },
    { $max: { seq: maxSeq } },
    { upsert: true }
  );
}

async function generateIndentNumber() {
  const year = new Date().getFullYear();

  if (isConnected()) {
    const counterId = 'indentNo';
    await seedMongoCounterIfNeeded(counterId);
    const updated = await Counter.findOneAndUpdate(
      { _id: counterId },
      { $inc: { seq: 1 } },
      { new: true }
    );
    const sequence = String(updated.seq).padStart(6, '0');
    return `IND-${year}-${sequence}`;
  }

  const maxExisting = getMaxIndentSuffix(mem.indents);
  memCounter = Math.max(memCounter, maxExisting) + 1;
  const sequence = String(memCounter).padStart(6, '0');
  return `IND-${year}-${sequence}`;
}

module.exports = {
  generateIndentNumber,
  resetIndentCounter,
  resyncMongoCounter,
  getMaxIndentSuffix
};
