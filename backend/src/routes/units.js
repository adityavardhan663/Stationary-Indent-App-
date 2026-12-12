const express = require('express');
const router = express.Router();
const protect = require('../middleware/protect');
const { UNITS, ACADEMIC_UNITS, NON_ACADEMIC_UNITS } = require('../config/units');

router.get('/', protect, (req, res) => {
  res.json({
    data: {
      units: UNITS.map(u => ({ ...u })),
      academic: [...ACADEMIC_UNITS],
      nonAcademic: [...NON_ACADEMIC_UNITS]
    }
  });
});

module.exports = router;
