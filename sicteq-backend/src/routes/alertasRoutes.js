const express = require('express');
const router = express.Router();

const { getAlertas, getUrgentes } = require('../controllers/alertasController');

router.get('/', getAlertas);
router.get('/urgentes', getUrgentes);

module.exports = router;
