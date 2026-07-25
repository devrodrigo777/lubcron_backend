const fs = require('fs');
const path = require('path');

const LOG_FILE_PATH = path.join(__dirname, '../data/cron_logs.json');

function getCronLogs() {
  try {
    const dir = path.dirname(LOG_FILE_PATH);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    if (!fs.existsSync(LOG_FILE_PATH)) {
      fs.writeFileSync(LOG_FILE_PATH, JSON.stringify([], null, 2));
      return [];
    }
    const data = fs.readFileSync(LOG_FILE_PATH, 'utf8');
    return JSON.parse(data || '[]');
  } catch (err) {
    console.error('Error reading cron logs:', err);
    return [];
  }
}

function saveCronLog(status, message, logLines) {
  try {
    const logs = getCronLogs();
    const newEntry = {
      id: Date.now().toString() + Math.random().toString(36).substr(2, 5),
      timestamp: new Date().toISOString(),
      status,
      message,
      logs: logLines
    };
    logs.unshift(newEntry); // Newest first
    
    // Limit to last 50 entries
    if (logs.length > 50) {
      logs.splice(50);
    }
    
    fs.writeFileSync(LOG_FILE_PATH, JSON.stringify(logs, null, 2));
    return newEntry;
  } catch (err) {
    console.error('Error saving cron log:', err);
  }
}

module.exports = {
  getCronLogs,
  saveCronLog
};
