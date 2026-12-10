import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, FlipVertical2, Plus, Trash2 } from 'lucide-react';
import { fmt } from './shapes';
import { PART_DEFS, computeCompound, newPart, partDef, type Part } from './compound';

const MAX_PARTS = 4;
const SUB = ['₁', '₂', '₃', '₄'];

/** Editor + step-by-step working for a compound (gabungan) solid. */
export default function CompoundPanel({
  parts,
  setParts,
  explode,
  setExplode,
}: {
  parts: Part[];
  setParts: React.Dispatch<React.SetStateAction<Part[]>>;
  explode: number;
  setExplode: (v: number) => void;
}) {
  const [addType, setAddType] = useState(PART_DEFS[0].id);
  const update = (uid: number, fn: (p: Part) => Part) => setParts((prev) => prev.map((p) => (p.uid === uid ? fn(p) : p)));
  const move = (i: number, dir: -1 | 1) =>
    setParts((prev) => {
      const next = [...prev];
      const j = i + dir;
      if (j < 0 || j >= next.length) return prev;
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  return (
    <div className="space-y-4">
      {parts.length > 1 && (
        <div className="rounded-xl bg-white/5 p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] uppercase tracking-wider text-slate-400">Pisahkan bangun</span>
            <button
              onClick={() => setExplode(explode > 0.5 ? 0 : 1)}
              className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-amber-400 text-slate-900"
            >
              {explode > 0.5 ? 'Satukan' : 'Pisahkan'}
            </button>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={explode}
            onChange={(e) => setExplode(parseFloat(e.target.value))}
            className="w-full accent-amber-400"
            aria-label="Pisahkan bangun"
          />
          {explode > 0.05 && (
            <p className="text-xs text-amber-200 leading-relaxed">
              Bidang kuning adalah bidang yang tadinya menempel. Ada di kedua bangun, makanya dikurangi 2 kali dari jumlah luas
              permukaan.
            </p>
          )}
        </div>
      )}

      <div className="space-y-2">
        <div className="text-[11px] uppercase tracking-wider text-slate-400">Susunan (bawah → atas)</div>
        {parts.map((part, i) => {
          const def = partDef(part.type);
          return (
            <div key={part.uid} className="rounded-xl bg-white/5 p-2.5 space-y-2">
              <div className="flex items-center gap-2">
                <span
                  className="w-5 h-5 shrink-0 rounded-full flex items-center justify-center text-[11px] font-bold text-slate-900"
                  style={{ backgroundColor: def.color }}
                >
                  {i + 1}
                </span>
                <span className="flex-1 text-sm font-medium truncate">
                  {def.name}
                  {part.flipped && <span className="text-slate-400 font-normal"> (terbalik)</span>}
                </span>
                {def.canFlip && (
                  <button
                    onClick={() => update(part.uid, (p) => ({ ...p, flipped: !p.flipped }))}
                    className={`p-1 rounded hover:bg-white/10 ${part.flipped ? 'text-amber-300' : 'text-slate-400'}`}
                    title="Balik atas-bawah"
                  >
                    <FlipVertical2 className="w-4 h-4" />
                  </button>
                )}
                <button onClick={() => move(i, -1)} disabled={i === 0} className="p-1 rounded hover:bg-white/10 text-slate-400 disabled:opacity-30" title="Turunkan">
                  <ArrowDown className="w-4 h-4" />
                </button>
                <button
                  onClick={() => move(i, 1)}
                  disabled={i === parts.length - 1}
                  className="p-1 rounded hover:bg-white/10 text-slate-400 disabled:opacity-30"
                  title="Naikkan"
                >
                  <ArrowUp className="w-4 h-4" />
                </button>
                <button
                  onClick={() => setParts((prev) => prev.filter((p) => p.uid !== part.uid))}
                  disabled={parts.length <= 1}
                  className="p-1 rounded hover:bg-red-500/20 text-slate-400 disabled:opacity-30"
                  title="Hapus"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
              {def.params.map((pd) => (
                <label key={pd.key} className="flex items-center gap-2 text-xs text-slate-300">
                  <span className="w-28 shrink-0 truncate">{pd.label}</span>
                  <input
                    type="range"
                    min={pd.min}
                    max={pd.max}
                    step={0.5}
                    value={part.params[pd.key]}
                    onChange={(e) => update(part.uid, (p) => ({ ...p, params: { ...p.params, [pd.key]: parseFloat(e.target.value) } }))}
                    className="flex-1 min-w-0"
                    style={{ accentColor: def.color }}
                  />
                  <span className="w-10 text-right font-semibold text-white">{fmt(part.params[pd.key])}</span>
                </label>
              ))}
            </div>
          );
        })}
        {parts.length < MAX_PARTS && (
          <div className="flex gap-1.5">
            <select
              value={addType}
              onChange={(e) => setAddType(e.target.value)}
              className="flex-1 min-w-0 rounded-lg bg-slate-800 border border-white/10 px-2 py-1.5 text-xs"
            >
              {PART_DEFS.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
            <button
              onClick={() => setParts((prev) => [...prev, newPart(addType)])}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white text-slate-900 text-xs font-semibold"
            >
              <Plus className="w-3.5 h-3.5" /> Tambah di atas
            </button>
          </div>
        )}
      </div>

      <CompoundWorking parts={parts} />

      <p className="text-[11px] text-slate-400 leading-relaxed">
        Satuan panjang dalam cm. Nilai dengan π dibulatkan 2 angka di belakang koma. Garis kuning putus-putus pada gambar
        menandai bidang yang menempel.
      </p>
    </div>
  );
}

/** Step-by-step volume and surface-area working for a stack of parts. */
export function CompoundWorking({ parts, show = 'both' }: { parts: Part[]; show?: 'both' | 'volume' | 'luas' }) {
  const result = useMemo(() => computeCompound(parts), [parts]);
  const anyApprox = result.items.some((it) => it.V.approx || it.L.approx) || result.joins.some((j) => !Number.isInteger(j.area));
  return (
    <div className="space-y-4">
      {show !== 'luas' && (
      <div className="rounded-xl bg-white/5 p-3 space-y-1 font-mono text-[12px]">
        <div className="font-sans text-[11px] uppercase tracking-wider text-slate-400 mb-1">Volume gabungan</div>
        {result.items.map((it, i) => (
          <div key={it.part.uid}>
            V{SUB[i]} ({it.def.name}) = {it.V.rumus} = {it.V.substitusi} {it.V.approx ? '≈' : '='} {fmt(it.V.value)}
          </div>
        ))}
        <div className="pt-1 text-slate-300">
          V = {result.items.map((_, i) => `V${SUB[i]}`).join(' + ')}
        </div>
        <div className="text-slate-300">= {result.items.map((it) => fmt(it.V.value)).join(' + ')}</div>
        <div className="font-bold text-emerald-300">
          {anyApprox ? '≈' : '='} {fmt(result.volume)} cm³
        </div>
      </div>
      )}

      {show !== 'volume' && (
      <div className="rounded-xl bg-white/5 p-3 space-y-1 font-mono text-[12px]">
        <div className="font-sans text-[11px] uppercase tracking-wider text-slate-400 mb-1">Luas permukaan gabungan</div>
        {result.items.map((it, i) => (
          <div key={it.part.uid}>
            L{SUB[i]} ({it.def.name}) = {it.L.rumus} = {it.L.substitusi} {it.L.approx ? '≈' : '='} {fmt(it.L.value)}
          </div>
        ))}
        {result.joins.length > 0 ? (
          <>
            <div className="font-sans text-xs text-amber-200 pt-1.5 leading-relaxed">
              Bidang yang menempel tidak terlihat dari luar, jadi dikurangi 2 kali (sekali dari tiap bangun):
            </div>
            {result.joins.map((j) => (
              <div key={`${j.lower}-${j.upper}`} className="text-amber-200">
                {j.lower + 1}–{j.upper + 1}: {j.desc} {Number.isInteger(j.area) ? '=' : '≈'} {fmt(j.area)}
              </div>
            ))}
          </>
        ) : (
          parts.length > 1 && <div className="font-sans text-xs text-slate-400 pt-1">Tidak ada bidang yang menempel penuh.</div>
        )}
        <div className="pt-1 text-slate-300">
          L = {result.items.map((_, i) => `L${SUB[i]}`).join(' + ')}
          {result.joins.length > 0 && ` − 2 × (${result.joins.map((j) => `B${j.lower + 1}${j.upper + 1}`).join(' + ')})`}
        </div>
        <div className="text-slate-300">
          = {fmt(result.sumLuas)}
          {result.joins.length > 0 && ` − 2 × ${fmt(result.joins.reduce((s, j) => s + j.area, 0))}`}
        </div>
        <div className="font-bold text-emerald-300">
          {anyApprox ? '≈' : '='} {fmt(result.luas)} cm²
        </div>
      </div>
      )}
    </div>
  );
}
