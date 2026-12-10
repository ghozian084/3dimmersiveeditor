import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, XCircle, ChevronRight, Lightbulb } from 'lucide-react';
import { fmt } from './shapes';
import { CATEGORIES, isCorrect, parseAnswer, type Category, type Question } from './practice';
import { CompoundWorking } from './CompoundPanel';

type Feedback = { kind: 'correct' } | { kind: 'wrong' } | { kind: 'invalid' } | null;

/** One practice question at a time: answer, check, and reveal the worked solution. */
export default function PracticePanel({
  question,
  category,
  onCategory,
  onNext,
}: {
  question: Question;
  category: Category | 'semua';
  onCategory: (c: Category | 'semua') => void;
  onNext: () => void;
}) {
  const [input, setInput] = useState('');
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [revealed, setRevealed] = useState(false);
  const [solved, setSolved] = useState(false);
  const [score, setScore] = useState({ correct: 0, total: 0 });
  const countedRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setInput('');
    setFeedback(null);
    setRevealed(false);
    setSolved(false);
    countedRef.current = false;
    inputRef.current?.focus();
  }, [question.id]);

  const check = () => {
    const value = parseAnswer(input);
    if (value === null) {
      setFeedback({ kind: 'invalid' });
      return;
    }
    const ok = isCorrect(question, value);
    setFeedback({ kind: ok ? 'correct' : 'wrong' });
    // A question counts once: on its first checked answer, and only if the solution wasn't peeked at.
    if (!countedRef.current) {
      countedRef.current = true;
      setScore((s) => ({ correct: s.correct + (ok && !revealed ? 1 : 0), total: s.total + 1 }));
    }
    if (ok) setSolved(true);
  };

  const answerText = `${question.usesPi ? '≈ ' : ''}${fmt(question.answer)}${question.unit ? ' ' + question.unit : ''}`;
  const ex = question.explanation;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1.5">
        {CATEGORIES.map((c) => (
          <button
            key={c.id}
            onClick={() => onCategory(c.id)}
            className={`px-2.5 py-1 rounded-full text-xs border transition-colors ${
              category === c.id ? 'bg-white text-slate-900 border-white' : 'border-white/20 text-slate-300 hover:bg-white/10'
            }`}
          >
            {c.label}
          </button>
        ))}
      </div>

      <div className="flex items-center justify-between text-xs text-slate-400">
        <span>Skor</span>
        <span className="font-semibold text-white">
          {score.correct} benar dari {score.total} soal
        </span>
      </div>

      <div className="rounded-xl bg-white/5 p-3 text-sm leading-relaxed">{question.text}</div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          check();
        }}
        className="flex items-center gap-2"
      >
        <input
          ref={inputRef}
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            if (feedback?.kind !== 'correct') setFeedback(null);
          }}
          inputMode="decimal"
          placeholder="Jawabanmu"
          className="flex-1 min-w-0 rounded-lg bg-slate-800 border border-white/15 px-3 py-2 text-sm focus:outline-none focus:border-amber-300"
          aria-label="Jawaban"
        />
        {question.unit && <span className="text-sm text-slate-300">{question.unit}</span>}
        <button type="submit" className="px-3 py-2 rounded-lg bg-amber-400 text-slate-900 text-sm font-semibold">
          Periksa
        </button>
      </form>

      {feedback?.kind === 'correct' && (
        <div className="flex items-center gap-2 rounded-lg bg-emerald-500/15 border border-emerald-400/40 px-3 py-2 text-sm text-emerald-200">
          <CheckCircle2 className="w-4 h-4 shrink-0" /> Benar! Jawabannya {answerText}.
        </div>
      )}
      {feedback?.kind === 'wrong' && (
        <div className="flex items-center gap-2 rounded-lg bg-red-500/15 border border-red-400/40 px-3 py-2 text-sm text-red-200">
          <XCircle className="w-4 h-4 shrink-0" /> Belum tepat. Periksa lagi rumus dan hitunganmu, atau lihat pembahasan.
        </div>
      )}
      {feedback?.kind === 'invalid' && (
        <div className="rounded-lg bg-white/5 px-3 py-2 text-sm text-slate-300">
          Tulis jawaban berupa angka, misalnya <span className="font-mono">154</span> atau <span className="font-mono">141,3</span>.
        </div>
      )}

      <div className="flex gap-2">
        <button
          onClick={() => setRevealed((v) => !v)}
          className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-white/20 text-sm hover:bg-white/10"
        >
          <Lightbulb className="w-4 h-4" /> {revealed ? 'Sembunyikan pembahasan' : 'Lihat pembahasan'}
        </button>
        <button
          onClick={onNext}
          className={`flex-1 flex items-center justify-center gap-1 px-3 py-2 rounded-lg text-sm font-semibold ${
            solved ? 'bg-emerald-400 text-slate-900' : 'bg-white text-slate-900'
          }`}
        >
          Soal berikutnya <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      {revealed && (
        <div className="space-y-3">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Pembahasan</div>
          {ex.kind === 'formula' && (
            <div className="rounded-xl bg-white/5 p-3 space-y-1 font-mono text-[13px]">
              <div className="font-sans text-[11px] uppercase tracking-wider text-slate-400">{ex.title}</div>
              <div>{ex.f.rumus}</div>
              <div className="text-slate-300">= {ex.f.substitusi}</div>
              <div className="font-bold text-emerald-300">= {ex.f.hasil}</div>
            </div>
          )}
          {ex.kind === 'compound' && <CompoundWorking parts={ex.parts} show={ex.show} />}
          {ex.kind === 'text' && <div className="rounded-xl bg-white/5 p-3 text-sm leading-relaxed">{ex.text}</div>}
          <div className="text-sm">
            Jawaban: <span className="font-bold text-emerald-300">{answerText}</span>
          </div>
          {question.usesPi && (
            <p className="text-[11px] text-slate-400 leading-relaxed">
              Hasil di atas memakai nilai π yang tepat. Jawaban dengan π = 22/7 atau 3,14 tetap dianggap benar.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
