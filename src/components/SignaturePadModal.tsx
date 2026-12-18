import React, { useEffect, useRef, useState } from 'react';
import { X, Eraser, Check, AlertTriangle } from 'lucide-react';
import { compressCanvasToModernFormat } from '../lib/mediaStorage';
import { EntryPlayers } from './MatchupDisplay';
import type { HydratedEntry, HydratedMatch } from '../types/database';

interface SignaturePadModalProps {
  match: HydratedMatch;
  side: 'A' | 'B';
  entry: HydratedEntry;
  mode: 'sign' | 'dispute';
  onClose: () => void;
  onSubmitSignature: (params: {
    entryId: string;
    playerId: string | null;
    signatureDataUrl: string;
  }) => Promise<void>;
  onSubmitDispute: (params: { entryId: string; reason: string }) => Promise<void>;
}

export const SignaturePadModal: React.FC<SignaturePadModalProps> = ({
  match,
  side,
  entry,
  mode,
  onClose,
  onSubmitSignature,
  onSubmitDispute,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [hasStroke, setHasStroke] = useState(false);
  const [selectedPlayerId, setSelectedPlayerId] = useState<string>(entry.players[0]?.id ?? '');
  const [disputeReason, setDisputeReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!entry.players.some((p) => p.id === selectedPlayerId)) {
      setSelectedPlayerId(entry.players[0]?.id ?? '');
    }
  }, [entry.id, entry.players, selectedPlayerId]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = '#272838';
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  }, [mode]);

  const getCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) * canvas.width) / rect.width,
      y: ((e.clientY - rect.top) * canvas.height) / rect.height,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    canvas.setPointerCapture(e.pointerId);
    const { x, y } = getCoords(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
    setDrawing(true);
    setHasStroke(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing || !canvasRef.current) return;
    const ctx = canvasRef.current.getContext('2d');
    if (!ctx) return;
    const { x, y } = getCoords(e);
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const handlePointerUp = () => {
    setDrawing(false);
  };

  const clearPad = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    setHasStroke(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      if (mode === 'sign') {
        if (!hasStroke || !canvasRef.current) {
          setErrorMsg('Sign inside the box before confirming.');
          setSubmitting(false);
          return;
        }
        const dataUrl = compressCanvasToModernFormat(canvasRef.current, {
          maxWidth: 320,
          maxHeight: 112,
          quality: 0.72,
        });
        await onSubmitSignature({
          entryId: entry.id,
          playerId: selectedPlayerId || entry.players[0]?.id || null,
          signatureDataUrl: dataUrl,
        });
      } else {
        if (disputeReason.trim().length < 5) {
          setErrorMsg('Describe the score discrepancy for the Head Umpire.');
          setSubmitting(false);
          return;
        }
        await onSubmitDispute({ entryId: entry.id, reason: disputeReason.trim() });
      }
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save submission.');
    } finally {
      setSubmitting(false);
    }
  };

  const scoreSummary =
    match.games.map((g) => `${g.score_a}-${g.score_b}`).join(', ') || '0-0';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1B1C28]/75 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg rounded-[24px] bg-white p-5 text-[#272838] border border-[#CBE9D3]">
        <div className="flex items-start justify-between gap-4 border-b border-[#CBE9D3] pb-3.5">
          <div>
            <p className="label-caps text-[#127475]">
              Match #{match.match_number} · Side {side}
            </p>
            <h3 className="font-display text-2xl font-semibold tracking-[-0.03em] mt-0.5">
              {mode === 'sign' ? 'Verify final ' : 'Submit score '}
              <span className="font-serif-accent">{mode === 'sign' ? 'score' : 'dispute'}</span>
            </h3>
            <div className="flex flex-wrap items-center gap-1.5 text-sm text-[#565A70] mt-1">
              <EntryPlayers entry={entry} layout="inline" />
              <span>· Recorded Score:</span>
              <span className="font-mono-num font-bold text-[#272838]">{scoreSummary}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="h-10 w-10 flex items-center justify-center rounded-full border border-[#CBE9D3] hover:bg-[#E4FFE6] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {mode === 'sign' ? (
            <>
              {entry.players.length > 0 && (
                <div>
                  <label className="block label-caps text-[#565A70] mb-1.5">
                    Signing Player
                  </label>
                  <select
                    value={selectedPlayerId}
                    onChange={(e) => setSelectedPlayerId(e.target.value)}
                    className="w-full h-11 rounded-full border border-[#CBE9D3] bg-[#E4FFE6]/50 px-4 text-sm font-medium"
                  >
                    {entry.players.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.first_name} {p.last_name} ({p.display_name})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="label-caps text-[#565A70]">Player Signature</label>
                  <button
                    type="button"
                    onClick={clearPad}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#127475] hover:underline cursor-pointer"
                  >
                    <Eraser className="h-3.5 w-3.5" />
                    Clear
                  </button>
                </div>
                <canvas
                  ref={canvasRef}
                  width={460}
                  height={160}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerUp}
                  className="w-full h-40 touch-none rounded-[18px] border border-[#CBE9D3] bg-white cursor-crosshair"
                />
              </div>
            </>
          ) : (
            <div>
              <label className="block label-caps text-[#565A70] mb-1.5">
                Dispute Details for Head Umpire
              </label>
              <textarea
                rows={4}
                value={disputeReason}
                onChange={(e) => setDisputeReason(e.target.value)}
                placeholder="Explain the score or rule discrepancy..."
                className="w-full rounded-[18px] border border-[#CBE9D3] bg-[#E4FFE6]/40 p-4 text-sm"
              />
            </div>
          )}

          {errorMsg && (
            <div className="flex items-center gap-2 rounded-[18px] bg-red-50 border border-red-200 px-4 py-2.5 text-xs font-semibold text-red-700">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="h-11 rounded-full border border-[#CBE9D3] px-5 text-sm font-medium cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className={`inline-flex h-11 items-center gap-2 rounded-full px-6 text-sm font-semibold cursor-pointer ${
                mode === 'sign'
                  ? 'bg-[#E4FF1A] text-[#272838]'
                  : 'bg-[#272838] text-[#FFFFFF]'
              }`}
            >
              <Check className="h-4 w-4" />
              {submitting
                ? 'Saving...'
                : mode === 'sign'
                  ? 'Confirm & Sign'
                  : 'Submit Dispute'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
