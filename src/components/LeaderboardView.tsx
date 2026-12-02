import React, { useEffect, useState } from 'react';
import { Trophy, Medal, RefreshCw, Award } from 'lucide-react';
import { DomainItem, LeaderboardRecord } from '../types';
import { dataService } from '../services/dataService';
import { useAuth } from '../contexts/AuthContext';

export const LeaderboardView: React.FC = () => {
  const { user } = useAuth();
  const [filter, setFilter] = useState<'overall' | 'weekly' | 'monthly'>('overall');
  const [domainId, setDomainId] = useState<string>('all');
  const [domains, setDomains] = useState<DomainItem[]>([]);
  const [entries, setEntries] = useState<LeaderboardRecord[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    dataService.getDomains().then(setDomains);
  }, []);

  const loadLeaderboard = () => {
    setLoading(true);
    dataService
      .getLeaderboard(filter, domainId === 'all' ? undefined : domainId)
      .then((list) => {
        setEntries(list);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  };

  useEffect(() => {
    const unsub = dataService.subscribeLeaderboard(
      filter,
      domainId === 'all' ? undefined : domainId,
      (list) => {
        setEntries(list);
        setLoading(false);
      }
    );
    return () => unsub();
  }, [filter, domainId]);

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6 animate-fadeIn">
      <div className="bg-white rounded-2xl border border-[#E0DFDC] p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600">
            <Trophy className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-2xl font-extrabold text-[#191919]">
              Verified Intern Leaderboard
            </h1>
            <p className="text-sm text-[#666666]">
              Rankings computed strictly from verified project evaluations and difficulty-weighted points
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(['overall', 'weekly', 'monthly'] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`px-3.5 py-1.5 rounded-full text-xs font-semibold capitalize transition-colors cursor-pointer ${
                filter === f
                  ? 'bg-[#0A66C2] text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {f}
            </button>
          ))}
          <select
            value={domainId}
            onChange={(e) => setDomainId(e.target.value)}
            className="px-3 py-1.5 rounded-full border border-[#E0DFDC] text-xs font-medium bg-white text-[#191919]"
          >
            <option value="all">All Domains</option>
            {domains.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={loadLeaderboard}
            className="p-2 rounded-full border border-[#E0DFDC] hover:bg-slate-50 text-slate-600 cursor-pointer"
            title="Refresh"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-[#E0DFDC] overflow-hidden">
        {entries.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <Award className="w-10 h-10 text-slate-300 mx-auto" />
            <p className="font-semibold text-[#191919]">No ranked submissions yet</p>
            <p className="text-sm text-[#666666]">
              Complete and get your internship tasks verified to earn points and badges on the leaderboard.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E0DFDC] bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <th className="py-3.5 px-4">Rank</th>
                  <th className="py-3.5 px-4">Intern</th>
                  <th className="py-3.5 px-4">Domain</th>
                  <th className="py-3.5 px-4 text-center">Tasks</th>
                  <th className="py-3.5 px-4 text-center">Avg Score</th>
                  <th className="py-3.5 px-4">Badges</th>
                  <th className="py-3.5 px-4 text-right">Points</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {entries.map((entry, i) => {
                  const isMe = user?.uid === entry.userId;
                  return (
                    <tr
                      key={entry.userId}
                      className={isMe ? 'bg-blue-50/50' : 'hover:bg-slate-50/80'}
                    >
                      <td className="py-3.5 px-4 font-bold">
                        <div className="flex items-center gap-1.5">
                          {entry.rank <= 3 ? (
                            <Medal
                              className={`w-5 h-5 ${
                                entry.rank === 1
                                  ? 'text-amber-500'
                                  : entry.rank === 2
                                  ? 'text-slate-400'
                                  : 'text-amber-700'
                              }`}
                            />
                          ) : (
                            <span className="text-slate-500">#{entry.rank || i + 1}</span>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-[#191919]">
                          {entry.userName} {isMe && <span className="text-xs text-[#0A66C2]">(You)</span>}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-[#666666]">
                        {entry.domainName || entry.domainId || 'Virtual Internship'}
                      </td>
                      <td className="py-3.5 px-4 text-center font-semibold">
                        {entry.tasksCompleted}/5
                      </td>
                      <td className="py-3.5 px-4 text-center">
                        <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-[#057642] text-xs font-bold">
                          {entry.averageScore}%
                        </span>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex flex-wrap gap-1">
                          {(entry.badges || []).slice(0, 3).map((b, idx) => (
                            <span
                              key={idx}
                              className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-medium"
                            >
                              {b}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-right font-extrabold text-[#0A66C2]">
                        {entry.totalPoints} pts
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
