-- =============================================================================
-- Digital Signage CMS — Esquema Inicial PostgreSQL
-- Compatible con SQLAlchemy create_all() y auto-ejecutado por Docker al iniciar
-- =============================================================================

CREATE TABLE IF NOT EXISTS playlists (
    id SERIAL PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    description VARCHAR(255),
    inactivity_timeout_sec INTEGER NOT NULL DEFAULT 30,
    show_banner BOOLEAN NOT NULL DEFAULT TRUE,
    banner_text VARCHAR(200) NOT NULL DEFAULT 'Pase su producto por el lector o toque la pantalla para consultar el precio',
    version INTEGER NOT NULL DEFAULT 1,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS media_files (
    id SERIAL PRIMARY KEY,
    title VARCHAR(150) NOT NULL,
    filename VARCHAR(255) NOT NULL,
    original_filename VARCHAR(255),
    media_type VARCHAR(20) NOT NULL CHECK (media_type IN ('video', 'image')),
    mime_type VARCHAR(80) NOT NULL,
    checksum_sha256 VARCHAR(64) NOT NULL UNIQUE,
    file_size_bytes BIGINT NOT NULL DEFAULT 0,
    default_duration_sec INTEGER NOT NULL DEFAULT 8,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS playlist_items (
    id SERIAL PRIMARY KEY,
    playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    media_id INTEGER NOT NULL REFERENCES media_files(id) ON DELETE CASCADE,
    sort_order INTEGER NOT NULL DEFAULT 1,
    custom_duration_sec INTEGER,
    is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    starts_at TIMESTAMPTZ,
    ends_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_playlist_items_playlist_sort
    ON playlist_items(playlist_id, sort_order);

CREATE TABLE IF NOT EXISTS devices (
    id SERIAL PRIMARY KEY,
    device_code VARCHAR(60) NOT NULL UNIQUE,
    ip_address VARCHAR(45),
    name VARCHAR(120) NOT NULL,
    device_type VARCHAR(30) NOT NULL DEFAULT 'price_checker' CHECK (device_type IN ('price_checker', 'turn_display')),
    queue_department VARCHAR(50),
    zone VARCHAR(80),
    assigned_playlist_id INTEGER REFERENCES playlists(id) ON DELETE SET NULL,
    audio_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    is_online BOOLEAN NOT NULL DEFAULT FALSE,
    last_seen TIMESTAMPTZ,
    sync_status VARCHAR(20) NOT NULL DEFAULT 'pending',
    sync_progress INTEGER NOT NULL DEFAULT 0,
    reported_playlist_version INTEGER,
    auth_status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (auth_status IN ('pending', 'approved', 'blocked')),
    device_token VARCHAR(80) UNIQUE,
    pairing_code VARCHAR(12),
    user_agent VARCHAR(255),
    notes VARCHAR(255),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_devices_ip_address ON devices(ip_address);
CREATE INDEX IF NOT EXISTS idx_devices_assigned_playlist ON devices(assigned_playlist_id);
