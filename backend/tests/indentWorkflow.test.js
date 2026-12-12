require('dotenv').config();
delete process.env.MONGO_URI;

const test = require('node:test');
const assert = require('node:assert/strict');

test('Phase 3 - indentWorkflow.js Pure Rules (Exhaustive Unit Tests)', async (t) => {
  await t.test('1. evaluateHodAction covers all roles, statuses, units, and self-approval', () => {
    const { evaluateHodAction } = require('../src/services/indentWorkflow');

    // Non-hod/admin roles rejected with 403
    for (const role of ['faculty', 'staff', 'ao', 'storekeeper', undefined, null]) {
      const res = evaluateHodAction({
        actor: { _id: 'u1', role, department: 'CSE' },
        indent: { status: 'REQUESTED', department: 'CSE' }
      });
      assert.deepEqual(res, {
        ok: false,
        status: 403,
        message: 'You are not authorized to perform this action.'
      });
    }

    // Wrong status -> 409 for both hod and admin
    for (const status of ['HOD_APPROVED', 'APPROVED', 'ISSUED', 'REJECTED', 'CANCELLED']) {
      for (const actor of [
        { _id: 'h1', role: 'hod', department: 'CSE' },
        { _id: 'a1', role: 'admin', department: '' }
      ]) {
        const res = evaluateHodAction({
          actor,
          indent: { status, department: 'CSE' }
        });
        assert.deepEqual(res, {
          ok: false,
          status: 409,
          message: `Cannot process an indent with status ${status}.`
        });
      }
    }

    // HOD acting on non-academic or invalid unit -> 403 no HOD approval needed
    for (const dept of ['Library', 'Accounting', 'Admin Office', 'Computer Science', '']) {
      const res = evaluateHodAction({
        actor: { _id: 'h1', role: 'hod', department: 'CSE' },
        indent: { status: 'REQUESTED', department: dept }
      });
      assert.deepEqual(res, {
        ok: false,
        status: 403,
        message: 'This request does not require Head of Department approval.'
      });
    }

    // HOD acting on another academic department -> 403 own department only
    const otherDeptRes = evaluateHodAction({
      actor: { _id: 'h1', role: 'hod', department: 'CSE' },
      indent: { status: 'REQUESTED', department: 'ECE' }
    });
    assert.deepEqual(otherDeptRes, {
      ok: false,
      status: 403,
      message: 'You can only act on requests from your own department.'
    });

    // HOD acting on own department REQUESTED (including self-request) -> ok
    assert.deepEqual(
      evaluateHodAction({
        actor: { _id: 'h1', role: 'hod', department: 'CSE' },
        indent: { status: 'REQUESTED', department: 'CSE', requester: 'h1' }
      }),
      { ok: true }
    );

    // Admin passes on REQUESTED
    assert.deepEqual(
      evaluateHodAction({
        actor: { _id: 'a1', role: 'admin', department: '' },
        indent: { status: 'REQUESTED', department: 'CSE' }
      }),
      { ok: true }
    );
  });

  await t.test('2. evaluateAoAction covers every role, status, unit type, HOD availability, and skippedHod flag', () => {
    const { evaluateAoAction } = require('../src/services/indentWorkflow');

    // Non-ao/admin roles rejected with 403
    for (const role of ['faculty', 'staff', 'hod', 'storekeeper', undefined, null]) {
      const res = evaluateAoAction({
        actor: { _id: 'u1', role },
        indent: { status: 'HOD_APPROVED', department: 'CSE' },
        activeHods: []
      });
      assert.deepEqual(res, {
        ok: false,
        status: 403,
        message: 'You are not authorized to perform this action.'
      });
    }

    // HOD_APPROVED -> ok, skippedHod: false (for both ao and admin)
    for (const role of ['ao', 'admin']) {
      const res = evaluateAoAction({
        actor: { _id: 'u1', role },
        indent: { status: 'HOD_APPROVED', department: 'CSE' },
        activeHods: [{ available: true }]
      });
      assert.deepEqual(res, { ok: true, skippedHod: false });
    }

    // Disallowed statuses -> 409
    for (const status of ['APPROVED', 'ISSUED', 'REJECTED', 'CANCELLED']) {
      for (const role of ['ao', 'admin']) {
        const res = evaluateAoAction({
          actor: { _id: 'u1', role },
          indent: { status, department: 'CSE' },
          activeHods: []
        });
        assert.deepEqual(res, {
          ok: false,
          status: 409,
          message: `Cannot process an indent with status ${status}.`
        });
      }
    }

    // REQUESTED + admin -> ok; skippedHod depends on isAcademicUnit(department)
    assert.deepEqual(
      evaluateAoAction({
        actor: { _id: 'a1', role: 'admin' },
        indent: { status: 'REQUESTED', department: 'CSE' },
        activeHods: [{ available: true }]
      }),
      { ok: true, skippedHod: true }
    );
    assert.deepEqual(
      evaluateAoAction({
        actor: { _id: 'a1', role: 'admin' },
        indent: { status: 'REQUESTED', department: 'Library' },
        activeHods: []
      }),
      { ok: true, skippedHod: false }
    );
    assert.deepEqual(
      evaluateAoAction({
        actor: { _id: 'a1', role: 'admin' },
        indent: { status: 'REQUESTED', department: 'Legacy Unknown' },
        activeHods: []
      }),
      { ok: true, skippedHod: false }
    );

    // REQUESTED + AO + non-academic valid units -> ok, skippedHod: false
    for (const dept of ['Library', 'Accounting', 'Admin Office']) {
      assert.deepEqual(
        evaluateAoAction({
          actor: { _id: 'ao1', role: 'ao' },
          indent: { status: 'REQUESTED', department: dept },
          activeHods: []
        }),
        { ok: true, skippedHod: false }
      );
    }

    // REQUESTED + AO + invalid/legacy unit -> 403 unrecognised department
    for (const badDept of ['Computer Science', 'cse', '', 'Unknown']) {
      assert.deepEqual(
        evaluateAoAction({
          actor: { _id: 'ao1', role: 'ao' },
          indent: { status: 'REQUESTED', department: badDept },
          activeHods: []
        }),
        {
          ok: false,
          status: 403,
          message: 'This request has an unrecognised department. Please ask an administrator to correct it.'
        }
      );
    }

    // REQUESTED + AO + academic unit + available HOD -> 403 awaiting HOD approval
    assert.deepEqual(
      evaluateAoAction({
        actor: { _id: 'ao1', role: 'ao' },
        indent: { status: 'REQUESTED', department: 'CSE' },
        activeHods: [{ _id: 'h1', role: 'hod', active: true, department: 'CSE', available: true }]
      }),
      {
        ok: false,
        status: 403,
        message: 'The Head of Department is available. This request is awaiting HOD approval.'
      }
    );

    // available undefined also counts as available (available !== false)
    assert.deepEqual(
      evaluateAoAction({
        actor: { _id: 'ao1', role: 'ao' },
        indent: { status: 'REQUESTED', department: 'CSE' },
        activeHods: [{ _id: 'h1', role: 'hod', active: true, department: 'CSE' }]
      }),
      {
        ok: false,
        status: 403,
        message: 'The Head of Department is available. This request is awaiting HOD approval.'
      }
    );

    // REQUESTED + AO + academic unit + all active HODs unavailable -> ok, skippedHod: true
    assert.deepEqual(
      evaluateAoAction({
        actor: { _id: 'ao1', role: 'ao' },
        indent: { status: 'REQUESTED', department: 'CSE' },
        activeHods: [{ _id: 'h1', role: 'hod', active: true, department: 'CSE', available: false }]
      }),
      { ok: true, skippedHod: true }
    );

    // REQUESTED + AO + academic unit + no active HODs -> ok, skippedHod: true
    assert.deepEqual(
      evaluateAoAction({
        actor: { _id: 'ao1', role: 'ao' },
        indent: { status: 'REQUESTED', department: 'AIDS' },
        activeHods: []
      }),
      { ok: true, skippedHod: true }
    );

    // AO self-approval allowed
    assert.deepEqual(
      evaluateAoAction({
        actor: { _id: 'ao1', role: 'ao' },
        indent: { status: 'REQUESTED', department: 'Admin Office', requester: 'ao1' },
        activeHods: []
      }),
      { ok: true, skippedHod: false }
    );
  });

  await t.test('3. resolveStage returns exact pending-AO stage or null', () => {
    const { resolveStage } = require('../src/services/indentWorkflow');

    assert.equal(resolveStage({ status: 'HOD_APPROVED', department: 'CSE' }, [{ available: true }]), 'AWAITING_AO');
    assert.equal(resolveStage({ status: 'REQUESTED', department: 'Library' }, []), 'AWAITING_AO_DIRECT');
    assert.equal(resolveStage({ status: 'REQUESTED', department: 'Accounting' }, []), 'AWAITING_AO_DIRECT');
    assert.equal(resolveStage({ status: 'REQUESTED', department: 'Admin Office' }, []), 'AWAITING_AO_DIRECT');
    assert.equal(
      resolveStage({ status: 'REQUESTED', department: 'CSE' }, [{ available: false }]),
      'AWAITING_HOD_UNAVAILABLE'
    );
    assert.equal(
      resolveStage({ status: 'REQUESTED', department: 'AIDS' }, []),
      'AWAITING_HOD_UNAVAILABLE'
    );
    // Available HOD exists for academic REQUESTED -> null (not ready for AO)
    assert.equal(
      resolveStage({ status: 'REQUESTED', department: 'CSE' }, [{ available: true }]),
      null
    );
    // Invalid department REQUESTED -> null
    assert.equal(
      resolveStage({ status: 'REQUESTED', department: 'Computer Science' }, []),
      null
    );
    // Terminal or approved statuses -> null
    for (const status of ['APPROVED', 'ISSUED', 'REJECTED', 'CANCELLED']) {
      assert.equal(resolveStage({ status, department: 'Library' }, []), null);
    }
  });

  await t.test('4. validateRejectionReason validates non-empty and 500-char limit', () => {
    const { validateRejectionReason } = require('../src/services/indentWorkflow');

    assert.deepEqual(validateRejectionReason(''), { error: 'A rejection reason is required.' });
    assert.deepEqual(validateRejectionReason('   '), { error: 'A rejection reason is required.' });
    assert.deepEqual(validateRejectionReason(null), { error: 'A rejection reason is required.' });
    assert.deepEqual(validateRejectionReason(123), { error: 'A rejection reason is required.' });
    assert.deepEqual(validateRejectionReason('a'.repeat(501)), {
      error: 'Rejection reason must be 500 characters or fewer.'
    });
    assert.deepEqual(validateRejectionReason('  ' + 'a'.repeat(500) + '  '), {
      reason: 'a'.repeat(500)
    });
    assert.deepEqual(validateRejectionReason('  Out of budget  '), {
      reason: 'Out of budget'
    });
  });
});
