CREATE DATABASE IF NOT EXISTS smart_gas_safety;
USE smart_gas_safety;

-- Real-time and historical gas sensor readings
CREATE TABLE IF NOT EXISTS sensor_readings (
    id INT AUTO_INCREMENT PRIMARY KEY,
    device_id VARCHAR(50) NOT NULL DEFAULT 'ESP32_KITCHEN_01',
    ppm_value FLOAT NOT NULL,
    status ENUM('SAFE', 'WARNING', 'DANGER') NOT NULL,
    valve_state ENUM('OPEN', 'CLOSED') NOT NULL,
    recorded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Audit log for manual overrides and automatic safety shutoffs
CREATE TABLE IF NOT EXISTS valve_events (
    id INT AUTO_INCREMENT PRIMARY KEY,
    device_id VARCHAR(50) NOT NULL DEFAULT 'ESP32_KITCHEN_01',
    action ENUM('OPEN', 'CLOSED') NOT NULL,
    trigger_source ENUM('AUTO_FAILSAFE', 'MANUAL_WEB', 'HARDWARE_RESET') NOT NULL,
    ppm_at_event FLOAT NULL,
    notes VARCHAR(255),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Default system thresholds configuration
CREATE TABLE IF NOT EXISTS system_settings (
    id INT PRIMARY KEY DEFAULT 1,
    warning_threshold_ppm INT NOT NULL DEFAULT 300,
    danger_threshold_ppm INT NOT NULL DEFAULT 600,
    auto_shutoff_enabled BOOLEAN NOT NULL DEFAULT TRUE
);

INSERT IGNORE INTO system_settings (id, warning_threshold_ppm, danger_threshold_ppm, auto_shutoff_enabled)
VALUES (1, 300, 600, TRUE);