# BazarPOS — Architecture, Migrations & Cross-Platform Deployment Guide

## 1. Architecture Overview
BazarPOS is a true offline-first Grocery Shop POS engineered for **Android APK (Capacitor)**, **Windows EXE (Electron)**, and **Web/PWA** from a single React + TypeScript codebase.

- **Local-First SQLite Engine**: Every device runs its own relational SQLite database (`src/db/sqliteEngine.ts`, versioned DDL in `src/db/migrations.ts`) persisted atomically to IndexedDB binary storage on Web/Capacitor and mirrored to `%APPDATA%/BazarPOS/bazarpos-main.sqlite` on Windows Electron.
- **Immutable Stock Ledger**: Product stock is never overwritten by `UPDATE stock = X`. Every sale (FEFO batch deduction), purchase, sale return, purchase return, and manual stock adjustment appends an immutable entry to `stock_ledger`. Live stock is computed as `SUM(base_qty_delta)`.
- **Bidirectional Offline-First Sync Engine (`src/sync/syncEngine.ts`)**:
  - Every local write enqueues a payload into `sync_queue` with a deterministic UUID and `idempotency_key` inside the same SQLite transaction.
  - Background and manual sync pushes batches of 25 queued operations to Supabase PostgreSQL (`supabase/migrations/001_initial_schema.sql`), never duplicating sales.
  - Incremental pulls track per-table `sync_checkpoints` (`updated_at > last_pulled_at`).
  - Timestamp/pending collisions are logged to `sync_conflicts` for interactive resolution (`Keep Local` vs `Accept Cloud`).

## 2. Supabase Cloud Backend Setup
1. Create a new Supabase project.
2. Open **SQL Editor** and run `supabase/migrations/001_initial_schema.sql` to provision all tables, indexes, and Row Level Security (`shop_memberships` isolation).
3. Create your shop row in `public.shops` and link your Supabase Auth user ID in `public.shop_memberships`.
4. Enter your Supabase Project URL and Anon Key in **Shop Settings -> Cloud Sync** (or `.env` via `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`).

## 3. Building the Android APK (Capacitor)
```bash
npm install
npm run build
npm install @capacitor/core @capacitor/cli @capacitor/android @capacitor-community/sqlite
npx cap add android
npx cap sync android
cd android && ./gradlew assembleRelease
```
Grant `CAMERA` and `BLUETOOTH_CONNECT` permissions in `android/app/src/main/AndroidManifest.xml` for mobile camera barcode scanning and Bluetooth thermal receipt printing.

## 4. Building the Windows EXE Installer (Electron)
```bash
npm install
npm run build
npm install -D electron electron-builder
# Compile electron/main.ts and electron/preload.ts to dist-electron/
npx tsc electron/main.ts electron/preload.ts --outDir dist-electron --module commonjs
npx electron-builder --win nsis
```
Output NSIS installer `.exe` will be generated in `release/`.
