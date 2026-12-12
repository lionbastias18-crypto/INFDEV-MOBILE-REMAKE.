import React, { useEffect, useState } from "react";
import { RecoveryReport, WorldBackupSnapshot } from "../types";
import { World } from "../services/worldPersistence";
import {
  createWorldBackup,
  deleteWorldBackup,
  getLastRecoveryReport,
  listQuarantinedRecords,
  listWorldBackups,
  QuarantinedRecord,
  restoreWorldFromBackup,
  runFullDataRecovery,
  verifyWorldIntegrity,
} from "../services/storageEngine";

interface DataRecoveryModalProps {
  isOpen: boolean;
  onClose: () => void;
  lang: "es" | "en";
  worlds: World[];
  onWorldsUpdated: (nextWorlds: World[]) => void;
  onExportFullRecoveryBundle: () => void;
}

export const DataRecoveryModal: React.FC<DataRecoveryModalProps> = ({
  isOpen,
  onClose,
  lang,
  worlds,
  onWorldsUpdated,
  onExportFullRecoveryBundle,
}) => {
  const [report, setReport] = useState<RecoveryReport | null>(() => getLastRecoveryReport());
  const [backups, setBackups] = useState<WorldBackupSnapshot[]>([]);
  const [quarantined, setQuarantined] = useState<QuarantinedRecord[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refreshArchive = async () => {
    const [bList, qList] = await Promise.all([listWorldBackups(), listQuarantinedRecords()]);
    setBackups(bList);
    setQuarantined(qList);
  };

  useEffect(() => {
    if (isOpen) {
      setReport(getLastRecoveryReport());
      void refreshArchive();
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleScanNow = async () => {
    setBusy(true);
    try {
      const { worlds: recovered, report: newReport } = await runFullDataRecovery();
      const byId = new Map<string, World>();
      for (const w of worlds) byId.set(w.id, w);
      for (const rw of recovered) {
        if (!byId.has(rw.id)) byId.set(rw.id, rw);
      }
      const merged = Array.from(byId.values());
      onWorldsUpdated(merged);
      setReport(newReport);
      await refreshArchive();
      setStatusMsg(
        lang === "es"
          ? `Escaneo completado: ${merged.length} mundos íntegros, ${newReport.restoredEditsCount.toLocaleString()} bloques editados preservados.`
          : `Scan complete: ${merged.length} healthy worlds, ${newReport.restoredEditsCount.toLocaleString()} block edits preserved.`
      );
    } finally {
      setBusy(false);
    }
  };

  const handleManualBackupAll = async () => {
    setBusy(true);
    try {
      let created = 0;
      for (const w of worlds) {
        if (w.worldType === "debug") continue;
        const b = await createWorldBackup(w, "manual");
        if (b) created++;
      }
      await refreshArchive();
      setStatusMsg(
        lang === "es"
          ? `Se crearon ${created} copias de seguridad manuales en IndexedDB.`
          : `Created ${created} manual backups in IndexedDB.`
      );
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyAllIntegrity = () => {
    let fixedTotal = 0;
    const nextWorlds = worlds.map((w) => {
      const check = verifyWorldIntegrity(w);
      fixedTotal += check.fixedCount;
      return check.repaired;
    });
    onWorldsUpdated(nextWorlds);
    setStatusMsg(
      fixedTotal > 0
        ? (lang === "es" ? `Se repararon ${fixedTotal} anomalías en tus mundos.` : `Repaired ${fixedTotal} world issues.`)
        : (lang === "es" ? "Verificación superada: 0 archivos corruptos." : "Integrity verified: 0 corrupt files.")
    );
  };

  const handleRestoreSnapshot = async (backupId: string) => {
    const restored = await restoreWorldFromBackup(backupId);
    if (!restored) return;
    const exists = worlds.some((w) => w.id === restored.id);
    const nextWorlds = exists
      ? worlds.map((w) => (w.id === restored.id ? restored : w))
      : [restored, ...worlds];
    onWorldsUpdated(nextWorlds);
    setStatusMsg(
      lang === "es"
        ? `Copia restaurada para "${restored.name}".`
        : `Backup restored for "${restored.name}".`
    );
  };

  return (
    <div
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      className="fixed inset-0 z-[100025] bg-black/90 flex flex-col items-center justify-start safe-area-inset p-2 sm:p-4 overflow-y-auto overscroll-contain"
    >
      <div className="voxel-panel bg-zinc-950 border-2 border-cyan-500/60 w-full max-w-[min(60rem,calc(100vw-1rem))] max-h-[calc(100dvh-1rem)] my-auto flex flex-col overflow-hidden text-white">
        <div className="flex flex-wrap items-center justify-between gap-3 p-4 border-b-2 border-zinc-800 bg-zinc-900/90 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 bg-cyan-600/25 border-2 border-cyan-400 flex items-center justify-center text-cyan-300">
              <i className="fas fa-shield-heart text-xl" />
            </div>
            <div>
              <h2 className="text-lg sm:text-xl font-black uppercase minecraft-font">
                {lang === "es" ? "CENTRO DE RECUPERACIÓN Y COPIAS" : "DATA RECOVERY & BACKUPS"}
              </h2>
              <p className="text-[11px] font-mono text-zinc-400">
                {lang === "es"
                  ? "Almacenamiento seguro IndexedDB + Autoreparación JSON + Respaldos instantáneos"
                  : "High-capacity IndexedDB + JSON Auto-Repair + Instant Snapshots"}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="voxel-btn bg-zinc-800 hover:bg-zinc-700 border-zinc-600 w-10 h-10 flex items-center justify-center cursor-pointer"
          >
            <i className="fas fa-times" />
          </button>
        </div>

        {statusMsg && (
          <div className="px-4 py-2.5 bg-emerald-950/90 border-b border-emerald-500/40 text-xs font-mono font-bold text-emerald-300">
            {statusMsg}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4">
          {/* Quick Actions */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={handleScanNow}
              className="voxel-btn bg-cyan-600 hover:bg-cyan-500 border-cyan-300 p-3 text-left flex flex-col gap-1 cursor-pointer"
            >
              <span className="text-xs font-black uppercase flex items-center gap-1.5">
                <i className="fas fa-magnifying-glass" />
                {lang === "es" ? "Escanear y Recuperar" : "Scan & Recover"}
              </span>
              <span className="text-[10px] font-mono text-cyan-100">
                {lang === "es" ? "Busca datos huérfanos o dañados" : "Scan orphan & damaged saves"}
              </span>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={handleManualBackupAll}
              className="voxel-btn bg-emerald-600 hover:bg-emerald-500 border-emerald-300 p-3 text-left flex flex-col gap-1 cursor-pointer"
            >
              <span className="text-xs font-black uppercase flex items-center gap-1.5">
                <i className="fas fa-floppy-disk" />
                {lang === "es" ? "Respaldar Mundos" : "Snapshot All"}
              </span>
              <span className="text-[10px] font-mono text-emerald-100">
                {lang === "es" ? `Guarda copia de ${worlds.length} mundos` : `Backup ${worlds.length} worlds`}
              </span>
            </button>

            <button
              type="button"
              onClick={handleVerifyAllIntegrity}
              className="voxel-btn bg-amber-600 hover:bg-amber-500 border-amber-300 p-3 text-left flex flex-col gap-1 cursor-pointer"
            >
              <span className="text-xs font-black uppercase flex items-center gap-1.5">
                <i className="fas fa-screwdriver-wrench" />
                {lang === "es" ? "Verificar Integridad" : "Verify Integrity"}
              </span>
              <span className="text-[10px] font-mono text-amber-100">
                {lang === "es" ? "Corrige posiciones o bloques NaN" : "Repair corrupt coordinates"}
              </span>
            </button>

            <button
              type="button"
              onClick={onExportFullRecoveryBundle}
              className="voxel-btn bg-purple-600 hover:bg-purple-500 border-purple-300 p-3 text-left flex flex-col gap-1 cursor-pointer"
            >
              <span className="text-xs font-black uppercase flex items-center gap-1.5">
                <i className="fas fa-file-export" />
                {lang === "es" ? "Exportar Todo (.JSON)" : "Export Bundle"}
              </span>
              <span className="text-[10px] font-mono text-purple-100">
                {lang === "es" ? "Cuenta + todos los mundos" : "Account + all worlds"}
              </span>
            </button>
          </div>

          {/* Last Recovery Diagnostic */}
          {report && (
            <div className="bg-zinc-900 border-2 border-zinc-800 p-3.5 flex flex-col gap-2">
              <div className="flex flex-wrap justify-between items-center gap-2">
                <h3 className="text-xs font-black uppercase text-cyan-300">
                  {lang === "es" ? "Último Diagnóstico Automático" : "Latest Recovery Diagnostic"}
                </h3>
                <span className="text-[10px] font-mono text-zinc-400">
                  {new Date(report.timestamp).toLocaleString()}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center font-mono">
                <div className="bg-zinc-950 border border-zinc-800 p-2">
                  <div className="text-lg font-black text-emerald-400">{report.recoveredWorlds}</div>
                  <div className="text-[10px] text-zinc-400 uppercase">{lang === "es" ? "Mundos" : "Worlds"}</div>
                </div>
                <div className="bg-zinc-950 border border-zinc-800 p-2">
                  <div className="text-lg font-black text-sky-400">{report.restoredEditsCount.toLocaleString()}</div>
                  <div className="text-[10px] text-zinc-400 uppercase">{lang === "es" ? "Bloques" : "Blocks"}</div>
                </div>
                <div className="bg-zinc-950 border border-zinc-800 p-2">
                  <div className="text-lg font-black text-amber-400">{report.repairedWorlds}</div>
                  <div className="text-[10px] text-zinc-400 uppercase">{lang === "es" ? "Reparados" : "Repaired"}</div>
                </div>
                <div className="bg-zinc-950 border border-zinc-800 p-2">
                  <div className="text-lg font-black text-purple-400">{report.recoveredEconomyFields.length}</div>
                  <div className="text-[10px] text-zinc-400 uppercase">{lang === "es" ? "Economía" : "Economy"}</div>
                </div>
              </div>
              {report.issuesFixed.length > 0 && (
                <p className="text-[11px] font-mono text-zinc-400">
                  {lang === "es" ? "Correcciones aplicadas:" : "Fixes:"} {report.issuesFixed.join(", ")}
                </p>
              )}
            </div>
          )}

          {/* World Backups List */}
          <div className="bg-zinc-900 border-2 border-zinc-800 p-3.5 flex flex-col gap-2">
            <h3 className="text-xs font-black uppercase text-white">
              {lang === "es"
                ? `Copias de Seguridad Disponibles (${backups.length})`
                : `Available Snapshots (${backups.length})`}
            </h3>
            {backups.length === 0 ? (
              <p className="text-xs font-mono text-zinc-500 py-4 text-center">
                {lang === "es"
                  ? "Aún no hay copias en IndexedDB. Pulsa 'Respaldar Mundos' o guarda un mundo."
                  : "No IndexedDB backups yet. Click 'Snapshot All' or save a world."}
              </p>
            ) : (
              <div className="flex flex-col gap-2 max-h-[240px] overflow-y-auto pr-1">
                {backups.map((b) => (
                  <div
                    key={b.backupId}
                    className="bg-zinc-950 border border-zinc-800 p-2.5 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div>
                      <p className="text-xs font-black text-white flex items-center gap-2">
                        <span>{b.worldName}</span>
                        <span className="text-[9px] font-mono uppercase px-1.5 py-0.5 bg-zinc-800 text-cyan-300 border border-cyan-500/30">
                          {b.reason}
                        </span>
                      </p>
                      <p className="text-[10px] font-mono text-zinc-400">
                        {new Date(b.createdAt).toLocaleString()} • {b.editCount} bloques •{" "}
                        {(b.sizeBytes / 1024).toFixed(1)} KB
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleRestoreSnapshot(b.backupId)}
                        className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-black uppercase cursor-pointer"
                      >
                        {lang === "es" ? "Restaurar" : "Restore"}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await deleteWorldBackup(b.backupId);
                          await refreshArchive();
                        }}
                        className="px-2.5 py-1.5 bg-zinc-800 hover:bg-rose-800 text-zinc-300 text-[10px] font-bold cursor-pointer"
                      >
                        <i className="fas fa-trash" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {quarantined.length > 0 && (
            <div className="bg-rose-950/30 border-2 border-rose-500/40 p-3 text-xs font-mono text-rose-200">
              <p className="font-black uppercase mb-1">
                {lang === "es"
                  ? `Registros dañados en cuarentena (${quarantined.length})`
                  : `Quarantined Corrupted Blobs (${quarantined.length})`}
              </p>
              {quarantined.slice(0, 3).map((q) => (
                <p key={q.id} className="text-[10px] text-rose-300 truncate">
                  {q.sourceKey}: {q.error}
                </p>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
