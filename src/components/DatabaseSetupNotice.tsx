import React, { useState } from 'react';
import { Check, Copy, Database, RefreshCw } from 'lucide-react';
import schemaSql from '../../supabase/schema.sql?raw';

interface DatabaseSetupNoticeProps {
  error: { code?: string; message: string };
  onRetry: () => void;
}

export const DatabaseSetupNotice: React.FC<DatabaseSetupNoticeProps> = ({ error, onRetry }) => {
  const [copied, setCopied] = useState(false);
  const [showSql, setShowSql] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(schemaSql);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setShowSql(true);
    }
  };

  return (
    <div className="mx-auto max-w-[1180px] px-4 md:px-5 py-6">
      <div className="rounded-[28px] bg-[#272838] p-7 text-[#F4F7FB] border border-[#3B3C55]">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-5">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 text-[#B1E4E3] label-caps">
              <Database className="h-4 w-4 text-[#E4FF1A]" />
              <span>Supabase Permissions Required</span>
            </div>
            <h3 className="font-display text-2xl font-semibold tracking-[-0.03em] text-white">
              Apply public read grants and Row-Level Security policies
            </h3>
            <p className="text-sm text-[#A9ABC2] max-w-2xl leading-relaxed">
              Your database tables are live and returned{' '}
              <span className="font-mono-num text-[#E4FF1A]">{error.code || '42501'}</span>:{' '}
              {error.message}. Run the provided SQL script in Supabase SQL Editor so spectator
              boards, schedules, and staff sign-ins connect cleanly.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex h-11 items-center gap-2 rounded-full bg-[#E4FF1A] px-5 text-sm font-semibold text-[#272838] cursor-pointer"
            >
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copied ? 'Copied SQL Script' : 'Copy RLS SQL'}
            </button>
            <button
              type="button"
              onClick={() => setShowSql((s) => !s)}
              className="inline-flex h-11 items-center rounded-full border border-[#3B3C55] px-5 text-sm font-medium text-[#F4F7FB] cursor-pointer"
            >
              {showSql ? 'Hide SQL' : 'View SQL'}
            </button>
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex h-11 items-center gap-2 rounded-full bg-[#127475] px-5 text-sm font-semibold text-white cursor-pointer"
            >
              <RefreshCw className="h-4 w-4" />
              Retry
            </button>
          </div>
        </div>

        {showSql && (
          <pre className="mt-6 max-h-80 overflow-auto rounded-[18px] bg-[#1B1C28] p-5 text-xs font-mono-num text-[#B1E4E3] border border-[#3B3C55]">
            {schemaSql}
          </pre>
        )}
      </div>
    </div>
  );
};
