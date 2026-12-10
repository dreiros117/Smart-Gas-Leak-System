const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const mysql = require('mysql2/promise');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json());

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] }
});

// MySQL Connection Pool (update credentials as needed)
const db = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'smart_gas_safety',
  waitForConnections: true,
  connectionLimit: 10
});

// In-memory state fallback (keeps system running even if MySQL is temporarily offline)
let systemState = {
  deviceId: 'ESP32_KITCHEN_01',
  ppm: 85,
  status: 'SAFE',
  valveState: 'OPEN', // Normally Closed Solenoid energized = OPEN
  warningThreshold: 300,
  dangerThreshold: 600,
  autoShutoff: true,
  espConnected: false,
  lastUpdated: new Date().toISOString()
};

function evaluateStatus(ppm) {
  if (ppm >= systemState.dangerThreshold) return 'DANGER';
  if (ppm >= systemState.warningThreshold) return 'WARNING';
  return 'SAFE';
}

function buildValveEvent({ action, triggerSource, ppm, notes, id = Date.now() }) {
  return {
    id,
    valve_state: action,
    valveState: action,
    trigger_source: triggerSource,
    trigger: triggerSource,
    ppm,
    description: notes,
    message: notes,
    created_at: new Date().toISOString()
  };
}

// Endpoint for ESP32 to push MQ2/MQ5 telemetry
app.post('/api/telemetry', async (req, res) => {
  const { deviceId = 'ESP32_KITCHEN_01', ppm, valveState } = req.body;
  if (typeof ppm !== 'number') {
    return res.status(400).json({ error: 'Invalid PPM reading' });
  }

  const status = evaluateStatus(ppm);
  let currentValve = valveState || systemState.valveState;
  let autoTriggered = false;

  // Enforce automatic shutoff if danger threshold breached
  if (status === 'DANGER' && systemState.autoShutoff && currentValve === 'OPEN') {
    currentValve = 'CLOSED';
    autoTriggered = true;
  }

  systemState = {
    ...systemState,
    deviceId,
    ppm,
    status,
    valveState: currentValve,
    espConnected: true,
    lastUpdated: new Date().toISOString()
  };

  // Broadcast to all connected web dashboards
  io.emit('telemetry_update', systemState);

  // Command ESP32 if valve needs to close immediately
  if (autoTriggered) {
    io.emit('valve_command', { valveState: 'CLOSED', trigger: 'AUTO_FAILSAFE' });
  }

  // Log asynchronously to MySQL
  try {
    await db.query(
      'INSERT INTO sensor_readings (device_id, ppm_value, status, valve_state) VALUES (?, ?, ?, ?)',
      [deviceId, ppm, status, currentValve]
    );
    if (autoTriggered) {
      const notes = 'Automatic shutoff triggered by danger threshold';
      const [result] = await db.query(
        'INSERT INTO valve_events (device_id, action, trigger_source, ppm_at_event, notes) VALUES (?, ?, ?, ?, ?)',
        [deviceId, 'CLOSED', 'AUTO_FAILSAFE', ppm, notes]
      );
      io.emit(
        'valve_event',
        buildValveEvent({
          id: result.insertId || Date.now(),
          action: 'CLOSED',
          triggerSource: 'AUTO_FAILSAFE',
          ppm,
          notes
        })
      );
    }
  } catch (err) {
    console.warn('MySQL log skipped:', err.message);
  }

  res.json({
    ok: true,
    commandedValveState: currentValve,
    status
  });
});

// Manual Solenoid Valve Control from React Dashboard
app.post('/api/valve', async (req, res) => {
  const requestedAction = req.body.action || req.body.valveState;
  const notes = req.body.notes || 'Manual dashboard toggle';

  if (!['OPEN', 'CLOSED'].includes(requestedAction)) {
    return res.status(400).json({ error: 'Action must be OPEN or CLOSED' });
  }

  // Safety lock: prevent opening valve if gas levels are currently in DANGER
  if (requestedAction === 'OPEN' && systemState.status === 'DANGER') {
    return res.status(409).json({
      error: 'Cannot open solenoid valve while gas concentration is in DANGER zone.'
    });
  }

  systemState.valveState = requestedAction;
  systemState.lastUpdated = new Date().toISOString();

  const eventObj = buildValveEvent({
    action: requestedAction,
    triggerSource: 'MANUAL_WEB',
    ppm: systemState.ppm,
    notes
  });

  try {
    const [result] = await db.query(
      'INSERT INTO valve_events (device_id, action, trigger_source, ppm_at_event, notes) VALUES (?, ?, ?, ?, ?)',
      [systemState.deviceId, requestedAction, 'MANUAL_WEB', systemState.ppm, notes]
    );
    if (result.insertId) eventObj.id = result.insertId;
  } catch (err) {
    console.warn('MySQL event log skipped:', err.message);
  }

  io.emit('telemetry_update', systemState);
  io.emit('valve_command', { valveState: requestedAction, trigger: 'MANUAL_WEB' });
  io.emit('valve_update', { valveState: requestedAction, event: eventObj });

  res.json({
    ok: true,
    valveState: requestedAction,
    state: systemState,
    event: eventObj
  });
});

// Update Threshold Settings
app.post('/api/settings', async (req, res) => {
  const { warningThreshold, dangerThreshold, autoShutoff } = req.body;
  systemState.warningThreshold = Number(warningThreshold) || systemState.warningThreshold;
  systemState.dangerThreshold = Number(dangerThreshold) || systemState.dangerThreshold;
  if (typeof autoShutoff === 'boolean') systemState.autoShutoff = autoShutoff;

  systemState.status = evaluateStatus(systemState.ppm);
  io.emit('telemetry_update', systemState);

  try {
    await db.query(
      'UPDATE system_settings SET warning_threshold_ppm = ?, danger_threshold_ppm = ?, auto_shutoff_enabled = ? WHERE id = 1',
      [systemState.warningThreshold, systemState.dangerThreshold, systemState.autoShutoff]
    );
  } catch (err) {
    console.warn('MySQL settings update skipped:', err.message);
  }

  res.json({ ok: true, state: systemState });
});

// Fetch recent logs
app.get('/api/logs', async (req, res) => {
  try {
    const [events] = await db.query('SELECT * FROM valve_events ORDER BY created_at DESC LIMIT 20');
    const [readings] = await db.query('SELECT * FROM sensor_readings ORDER BY recorded_at DESC LIMIT 30');
    res.json({ events, readings });
  } catch (err) {
    res.json({ events: [], readings: [], dbOffline: true });
  }
});

io.on('connection', (socket) => {
  socket.emit('telemetry_update', systemState);
});

const PORT = process.env.PORT || 4000;
server.listen(PORT, () => {
  console.log(`Smart Gas Safety Server running on http://localhost:${PORT}`);
});