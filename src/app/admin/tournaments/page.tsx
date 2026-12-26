'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import {
  Box,
  Container,
  Typography,
  Paper,
  Grid,
  InputAdornment,
  Card,
  CardContent,
  Button,
  Dialog,
  DialogTitle,
  Radio,
  RadioGroup,
  FormControlLabel,
  DialogContent,
  DialogActions,
  TextField,
  FormControl,
  FormHelperText,
  InputLabel,
  Select,
  MenuItem,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Chip,
  IconButton,
  Alert,
  CircularProgress,
  Tabs,
  Tab,
  Stack,
  Divider,
  ToggleButton,
  ToggleButtonGroup
} from '@mui/material';
import {
  Add,
  Edit,
  Delete,
  PlayArrow,
  Stop,
  CheckCircle,
  Schedule,
  EmojiEvents,
  People,
  SportsTennis,
  SportsFootball,
  Refresh,
  Download,
  ViewList,
  AccountTree,
} from '@mui/icons-material';
import TournamentBracket from '../../components/TournamentBracket';
import LeagueTable from '../../components/LeagueTable';
import { FORMAT_LABELS, TournamentFormat, qualifierCount } from '../../lib/league';
import { canEditTournaments } from '../../lib/roles';
import { COMPETITIONS, COMPETITION_LABELS, Competition, SCORE_LABEL, SPORT_KEYS, TOURNAMENT_SPORTS, competitionOf, divisionOptions, sportRules } from '../../lib/tournamentSports';
import GenerateFixturesDialog from '../../components/tournaments/GenerateFixturesDialog';
import { FixtureGroup, groupContents, normalizeGroups } from '../../lib/draw';
import { useSiteSettings } from '../../hooks/useSiteSettings';
import { MAX_SETS, cleanSets, fileLiveSet, hasLivePoints, setsText, setsWon, winnerSide } from '../../lib/liveScore';
import { readJson } from '../../lib/fetchJson';

interface Tournament {
  _id: string;
  name: string;
  sport: string;
  type: string;
  description?: string;
  status: 'upcoming' | 'ongoing' | 'completed';
  registrationFee: number;
  prizePool: number;
  maxParticipants: number;
  registrationDeadline: string;
  startDate: string;
  endDate?: string;
  venue: string;
  category: string;
  format?: TournamentFormat;
  qualifiers?: number;
  legs?: number;
  /** "Tournament type": open or inter-club (missing on older tournaments = open) */
  competition?: Competition;
  /** Registered categories that play one set of fixtures, as chosen at the last draw */
  fixtureGroups?: FixtureGroup[];
  /** Of those fixtures, the ones drawn for boys and girls separately */
  fixtureSeparate?: string[];
  createdBy: {
    name: string;
    email: string;
  };
}

interface Match {
  _id: string;
  tournamentId: string;
  round: string;
  matchNumber: number;
  player1Name: string;
  player2Name?: string;
  player1Partner?: string;
  player2Partner?: string;
  player1TeamId?: string;
  player2TeamId?: string;
  category?: string;
  nextMatchNumber?: number | null;
  stage?: 'league' | 'knockout';
  player1Seed?: number | null;
  player2Seed?: number | null;
  courtNumber?: string;
  scheduledTime?: string;
  status: 'scheduled' | 'live' | 'completed' | 'cancelled';
  score: {
    player1Sets: number;
    player2Sets: number;
    sets: Array<{
      set: number;
      player1Score: number;
      player2Score: number;
    }>;
  };
  winner?: string;
  winnerName?: string;
  duration?: number;
  liveScore?: {
    currentSet: number;
    player1CurrentScore: number;
    player2CurrentScore: number;
    server: 'player1' | 'player2';
  };
}

interface RegistrationRow {
  id: string;
  tournamentId: string;
  tournamentName: string;
  sport: string;
  venue: string;
  name: string;
  phone: string;
  email?: string;
  clubName?: string;
  partnerName: string;
  captainName?: string;
  sex: string;
  category: string;
  eventType: string;
  registrationFee: number;
  /** No fee: nothing to pay (the tournament is free, or the owner waived this entry) */
  free?: boolean;
  paymentChoice: 'pay_now' | 'pay_later';
  paymentStatus: 'pending' | 'completed' | 'failed';
  transactionId: string;
  registrationSource: 'public' | 'user' | 'admin';
  registeredAt: string | null;
}

interface RegSummary {
  total: number;
  payNow: number;
  payLater: number;
  completed: number;
  pending: number;
}

export default function AdminTournamentDashboard() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [matches, setMatches] = useState<Match[]>([]);
  const [selectedTournament, setSelectedTournament] = useState<string>('');
  const [activeTab, setActiveTab] = useState(0);
  const [error, setError] = useState('');
  const [fixturesView, setFixturesView] = useState<'list' | 'bracket'>('bracket');
  // The owner sets tournaments up; a coach only runs matches and enters scores
  // (the APIs enforce this — hiding the buttons just keeps the page honest)
  const owner = canEditTournaments(session?.user?.role);

  // Registrations tab state
  const [regLoading, setRegLoading] = useState(false);
  const [regExporting, setRegExporting] = useState(false);
  const [regAlert, setRegAlert] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const [regRows, setRegRows] = useState<RegistrationRow[]>([]);
  const [regSummary, setRegSummary] = useState<RegSummary>({ total: 0, payNow: 0, payLater: 0, completed: 0, pending: 0 });
  // Settings → Tournaments → default entry fee: what a new tournament's Registration Fee starts at
  const { settings } = useSiteSettings();
  const [regFilters, setRegFilters] = useState({
    tournamentId: 'all',
    paymentChoice: 'all',
    paymentStatus: 'all',
    source: 'all',
    search: '',
  });
  const [regEditDialog, setRegEditDialog] = useState(false);
  const [regEditRow, setRegEditRow] = useState<RegistrationRow | null>(null);
  const [regSaving, setRegSaving] = useState(false);

  // Registered players for match creation dropdowns
  const [registeredPlayers, setRegisteredPlayers] = useState<Array<{ id: string; label: string; name: string; partner: string; club: string }>>([]);
  // The "Generate fixtures" dialog (which categories play together, how clubs are drawn)
  const [generateDialog, setGenerateDialog] = useState(false);

  // Dialog states
  const [tournamentDialog, setTournamentDialog] = useState(false);
  const [matchDialog, setMatchDialog] = useState(false);
  const [scoreDialog, setScoreDialog] = useState(false);
  // "Delete one group": the matches of one set of fixtures only (the owner)
  const [groupDelete, setGroupDelete] = useState({ open: false, category: '', busy: false, error: '' });
  const [editingTournament, setEditingTournament] = useState<Tournament | null>(null);
  const [editingMatch, setEditingMatch] = useState<Match | null>(null);

  // Form states
  const [tournamentForm, setTournamentForm] = useState({
    name: '',
    sport: 'badminton',
    type: 'doubles',
    description: '',
    registrationFee: 0,
    prizePool: 0,
    maxParticipants: 32,
    registrationDeadline: '',
    startDate: '',
    endDate: '',
    venue: '',
    category: 'Open',
    format: 'knockout' as TournamentFormat,
    qualifiers: 4,
    legs: 1,
    competition: 'open' as Competition
  });

  const [matchForm, setMatchForm] = useState({
    round: '',
    matchNumber: 1,
    player1Name: '',
    player2Name: '',
    player1Partner: '',
    player2Partner: '',
    courtNumber: '',
    scheduledTime: ''
  });

  const [scoreForm, setScoreForm] = useState({
    round: '',
    matchNumber: 1,
    player1Name: '',
    player2Name: '',
    player1Partner: '',
    player2Partner: '',
    courtNumber: '',
    scheduledTime: '',
    status: 'scheduled' as 'scheduled' | 'live' | 'completed' | 'cancelled',
    player1Sets: 0,
    player2Sets: 0,
    sets: [] as Array<{set: number, player1Score: number, player2Score: number}>,
    winnerName: '',
    duration: 0,
    liveScore: {
      currentSet: 1,
      player1CurrentScore: 0,
      player2CurrentScore: 0,
      server: 'player1' as 'player1' | 'player2'
    }
  });
  // The scoring sheet as it stands this instant: a tap must never work from an older copy
  const formRef = useRef(scoreForm);
  formRef.current = scoreForm;
  // Points are saved as they are tapped — one request at a time per match, always the newest sheet
  const liveSave = useRef<{ running: Promise<void> | null; waiting: Map<string, any>; failed: { url: string; body: any } | null }>({ running: null, waiting: new Map(), failed: null });
  const [liveSaved, setLiveSaved] = useState<'' | 'saving' | 'saved' | 'failed'>('');

  // A link from the Money page: /admin/tournaments?tab=registrations&q=<name> opens the
  // Registrations tab on that entry
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('tab') !== 'registrations') return;
    setActiveTab(3);
    const q = params.get('q');
    if (q) setRegFilters((p) => ({ ...p, search: q }));
  }, []);

  // Check admin access
  useEffect(() => {
    if (status === 'loading') return;
    if (!session) {
      router.push('/auth/login?callbackUrl=/admin/tournaments');
      return;
    }
    fetchTournaments();
  }, [session, status]);

  const fetchRegisteredPlayers = async (tournamentId: string) => {
    try {
      const res = await fetch(`/api/admin/tournament-registrations?tournamentId=${tournamentId}&source=all&paymentChoice=all&paymentStatus=all`);
      const data = await res.json();
      if (data.success) {
        const sorted = (data.registrations || []).sort((a: any, b: any) =>
          new Date(a.registeredAt || 0).getTime() - new Date(b.registeredAt || 0).getTime()
        );
        setRegisteredPlayers(sorted.map((r: any, idx: number) => ({
          id: `I${idx + 1}`,
          label: `I${idx + 1} — ${r.name}${r.partnerName ? ` / ${r.partnerName}` : ''}`,
          name: r.name,
          partner: r.partnerName || '',
          club: r.clubName || '',
        })));
      }
    } catch { /* silently ignore */ }
  };

  // Fetch registrations when tab is active or filters change
  useEffect(() => {
    if (activeTab === 3) fetchRegistrations();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, regFilters]);

  const regQueryString = () => {
    const params = new URLSearchParams();
    params.set('tournamentId', regFilters.tournamentId);
    params.set('paymentChoice', regFilters.paymentChoice);
    params.set('paymentStatus', regFilters.paymentStatus);
    params.set('source', regFilters.source);
    if (regFilters.search.trim()) params.set('search', regFilters.search.trim());
    return params.toString();
  };

  const fetchRegistrations = async () => {
    try {
      setRegLoading(true);
      const res = await fetch(`/api/admin/tournament-registrations?${regQueryString()}`);
      const data = await res.json();
      if (data.success) {
        setRegRows(data.registrations || []);
        setRegSummary(data.summary || { total: 0, payNow: 0, payLater: 0, completed: 0, pending: 0 });
      } else {
        setRegAlert({ type: 'error', message: data.error || 'Failed to fetch registrations' });
      }
    } catch {
      setRegAlert({ type: 'error', message: 'Failed to fetch registrations' });
    } finally {
      setRegLoading(false);
    }
  };

  const downloadRegCsv = async () => {
    try {
      setRegExporting(true);
      const res = await fetch(`/api/admin/tournament-registrations?${regQueryString()}&format=csv`);
      if (!res.ok) throw new Error('Export failed');
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `tournament-registrations-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      setRegAlert({ type: 'success', message: 'CSV exported successfully' });
    } catch {
      setRegAlert({ type: 'error', message: 'Failed to export CSV' });
    } finally {
      setRegExporting(false);
    }
  };

  const handleRegEdit = (row: RegistrationRow) => {
    setRegEditRow({ ...row });
    setRegEditDialog(true);
  };

  const handleRegSave = async () => {
    if (!regEditRow) return;
    try {
      setRegSaving(true);
      const res = await fetch('/api/admin/tournament-registrations', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: regEditRow.id,
          name: regEditRow.name,
          phone: regEditRow.phone,
          email: regEditRow.email || '',
          clubName: regEditRow.clubName || '',
          partnerName: regEditRow.partnerName,
          captainName: regEditRow.captainName || '',
          registrationFee: regEditRow.registrationFee,
          sex: regEditRow.sex,
          category: regEditRow.category,
          eventType: regEditRow.eventType,
          paymentChoice: regEditRow.paymentChoice,
          paymentStatus: regEditRow.paymentStatus,
          transactionId: regEditRow.transactionId,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setRegAlert({ type: 'success', message: 'Registration updated' });
        setRegEditDialog(false);
        fetchRegistrations();
      } else {
        setRegAlert({ type: 'error', message: data.error || 'Update failed' });
      }
    } catch {
      setRegAlert({ type: 'error', message: 'Update failed' });
    } finally {
      setRegSaving(false);
    }
  };

  const handleRegDelete = async (id: string) => {
    if (!confirm('Delete this registration? This cannot be undone.')) return;
    try {
      const res = await fetch(`/api/admin/tournament-registrations?id=${id}`, { method: 'DELETE' });
      const data = await res.json();
      if (data.success) {
        setRegAlert({ type: 'success', message: 'Registration deleted' });
        fetchRegistrations();
      } else {
        setRegAlert({ type: 'error', message: data.error || 'Delete failed' });
      }
    } catch {
      setRegAlert({ type: 'error', message: 'Delete failed' });
    }
  };

  const fetchTournaments = async () => {
    try {
      const response = await fetch('/api/tournaments');
      const result = await response.json();
      
      if (result.success) {
        setTournaments(result.data);
        if (result.data.length > 0 && !selectedTournament) {
          setSelectedTournament(result.data[0]._id);
        }
      } else {
        setError(result.error || 'Failed to fetch tournaments');
      }
    } catch (error) {
      console.error('Error fetching tournaments:', error);
      setError('Failed to load tournaments');
    } finally {
      setLoading(false);
    }
  };

  const fetchMatches = async (tournamentId: string) => {
    if (!tournamentId) return;
    
    try {
      const response = await fetch(`/api/tournaments/${tournamentId}/matches`);
      const result = await response.json();
      
      if (result.success) {
        setMatches(result.data.matches);
      } else {
        setError(result.error || 'Failed to fetch matches');
      }
    } catch (error) {
      console.error('Error fetching matches:', error);
      setError('Failed to load matches');
    }
  };

  useEffect(() => {
    if (selectedTournament) {
      fetchMatches(selectedTournament);
      fetchRegisteredPlayers(selectedTournament);
    }
  }, [selectedTournament]);

  const handleCreateTournament = async () => {
    try {
      const response = await fetch('/api/tournaments', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(tournamentForm),
      });

      const result = await response.json();

      if (result.success) {
        setTournamentDialog(false);
        fetchTournaments();
        resetTournamentForm();
        alert('Tournament created successfully!');
      } else {
        alert(result.error || 'Failed to create tournament');
      }
    } catch (error) {
      console.error('Error creating tournament:', error);
      alert('Failed to create tournament');
    }
  };

  const handleUpdateTournament = async () => {
    if (!editingTournament) return;

    try {
      const response = await fetch(`/api/tournaments/${editingTournament._id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(tournamentForm),
      });

      const result = await response.json();

      if (result.success) {
        setTournamentDialog(false);
        fetchTournaments();
        resetTournamentForm();
        setEditingTournament(null);
        alert('Tournament updated successfully!');
      } else {
        alert(result.error || 'Failed to update tournament');
      }
    } catch (error) {
      console.error('Error updating tournament:', error);
      alert('Failed to update tournament');
    }
  };

  const handleDeleteTournament = async (id: string) => {
    if (!confirm('Are you sure you want to delete this tournament? This will also delete all associated matches and registrations.')) {
      return;
    }

    try {
      const response = await fetch(`/api/tournaments/${id}`, {
        method: 'DELETE',
      });

      const result = await response.json();

      if (result.success) {
        fetchTournaments();
        if (selectedTournament === id) {
          setSelectedTournament('');
          setMatches([]);
        }
        alert('Tournament deleted successfully!');
      } else {
        alert(result.error || 'Failed to delete tournament');
      }
    } catch (error) {
      console.error('Error deleting tournament:', error);
      alert('Failed to delete tournament');
    }
  };

  const handleCreateMatch = async () => {
    if (!selectedTournament) return;

    try {
      const response = await fetch(`/api/tournaments/${selectedTournament}/matches`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ...matchForm,
          player1Id: 'dummy-id', // You'll need proper player IDs
          player2Id: 'dummy-id'
        }),
      });

      const result = await response.json();

      if (result.success) {
        setMatchDialog(false);
        fetchMatches(selectedTournament);
        resetMatchForm();
        alert('Match created successfully!');
      } else {
        alert(result.error || 'Failed to create match');
      }
    } catch (error) {
      console.error('Error creating match:', error);
      alert('Failed to create match');
    }
  };

  const handleUpdateMatchScore = async (form: typeof scoreForm = formRef.current) => {
    if (!editingMatch) return;
    const completed = form.status === 'completed';
    if (singleScore && completed && editingMatch.stage !== 'league' && !form.winnerName) {
      alert(rules.scoring === 'points'
        ? 'Every bout needs a winner — pick who the judges gave it to.'
        : rules.scoring === 'runs'
          ? 'Knockout games need a winner — if scores are level, pick who won the super over.'
          : 'Knockout games need a winner — if it ended level, pick who won on penalties.');
      return;
    }
    // Scored in sets: whoever won more sets is the winner, unless one was chosen by hand
    const winnerName = !singleScore && completed ? form.winnerName || winnerBySets(form) : form.winnerName;
    if (!singleScore && completed && editingMatch.stage !== 'league' && !winnerName) {
      alert('Who won? Enter the set scores or choose the winner — a knockout match needs one.');
      return;
    }

    const url = `/api/tournaments/${editingMatch.tournamentId}/matches/${editingMatch._id}`;
    try {
      // a point that is still being saved must not arrive after this and put the match back to live
      await settleLive(url);
      const response = await fetch(url, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          round: form.round,
          matchNumber: form.matchNumber,
          player1Name: form.player1Name,
          player2Name: form.player2Name || undefined,
          player1Partner: form.player1Partner || undefined,
          player2Partner: form.player2Partner || undefined,
          courtNumber: form.courtNumber || undefined,
          scheduledTime: form.scheduledTime || undefined,
          status: form.status,
          score: {
            player1Sets: form.player1Sets,
            player2Sets: form.player2Sets,
            sets: singleScore ? [] : form.sets
          },
          // Only a finished match has a winner (the server marks any match with a winner as
          // completed). Football league games can end level, so an empty winner (a draw) is
          // sent as it is.
          winnerName: !completed ? '' : singleScore ? form.winnerName : winnerName || undefined,
          duration: form.duration,
          liveScore: form.status !== 'live'
            ? undefined
            : singleScore
              ? { currentSet: 1, player1CurrentScore: form.player1Sets, player2CurrentScore: form.player2Sets, server: 'player1' }
              : form.liveScore
        }),
      });

      const result = await readJson(response);

      if (result.success) {
        setScoreDialog(false);
        fetchMatches(selectedTournament);
        setEditingMatch(null);
        alert(completed && winnerName ? `Match completed. Winner: ${winnerName}` : 'Match updated successfully!');
      } else {
        alert(result.error || 'Failed to update match');
      }
    } catch (error) {
      console.error('Error updating match:', error);
      alert('Failed to update match');
    }
  };

  const resetTournamentForm = () => {
    setTournamentForm({
      name: '',
      sport: 'badminton',
      type: 'doubles',
      description: '',
      // a new tournament starts at the default fee; the owner types 0 for a free event
      registrationFee: settings.tournamentDefaultFee,
      prizePool: 0,
      maxParticipants: 32,
      registrationDeadline: '',
      startDate: '',
      endDate: '',
      venue: '',
      category: 'Open',
      format: 'knockout',
      qualifiers: 4,
      legs: 1,
      competition: 'open'
    });
  };

  const resetMatchForm = () => {
    setMatchForm({
      round: '',
      matchNumber: 1,
      player1Name: '',
      player2Name: '',
      player1Partner: '',
      player2Partner: '',
      courtNumber: '',
      scheduledTime: ''
    });
  };

  const openEditTournament = (tournament: Tournament) => {
    setEditingTournament(tournament);
    setTournamentForm({
      name: tournament.name,
      sport: tournament.sport,
      type: tournament.type,
      description: tournament.description || '',
      registrationFee: tournament.registrationFee,
      prizePool: tournament.prizePool,
      maxParticipants: tournament.maxParticipants,
      registrationDeadline: tournament.registrationDeadline ? new Date(tournament.registrationDeadline).toISOString().slice(0, 16) : '',
      startDate: new Date(tournament.startDate).toISOString().slice(0, 16),
      endDate: tournament.endDate ? new Date(tournament.endDate).toISOString().slice(0, 16) : '',
      venue: tournament.venue,
      category: tournament.category,
      format: tournament.format || 'knockout',
      qualifiers: tournament.qualifiers || 4,
      legs: tournament.legs || 1,
      competition: competitionOf(tournament)
    });
    setTournamentDialog(true);
  };

  const matchesByRound = useMemo(() => {
    return matches.reduce((acc: Record<string, Match[]>, m) => {
      if (!acc[m.round]) acc[m.round] = [];
      acc[m.round].push(m);
      return acc;
    }, {});
  }, [matches]);

  const currentTournament = tournaments.find((t) => t._id === selectedTournament);
  // badminton keeps set-by-set scores; football/cricket/karate/silambam enter one number per side
  const rules = sportRules(currentTournament?.sport);
  const singleScore = rules.scoring !== 'sets';
  const drawWord = rules.scoring === 'runs' ? 'Tie' : 'Draw';
  const hasLeague = matches.some((m) => m.stage === 'league');
  // What each fixture group holds when categories were put together ("Under 10 + Under 11")
  const fixtureGroups = useMemo(() => normalizeGroups(currentTournament?.fixtureGroups), [currentTournament]);
  // The club each registered entry gave, to show beside its name in the fixtures
  const clubOf = useMemo(() => {
    const key = (name?: string, partner?: string) => `${(name || '').trim().toLowerCase()}|${(partner || '').trim().toLowerCase()}`;
    const byTeam = new Map<string, string>();
    const byName = new Map<string, string>();
    registeredPlayers.forEach((p) => {
      byTeam.set(key(p.name, p.partner), p.club);
      if (!byName.has(key(p.name))) byName.set(key(p.name), p.club);
    });
    return (name?: string, partner?: string) => byTeam.get(key(name, partner)) ?? byName.get(key(name)) ?? '';
  }, [registeredPlayers]);

  // Dynamic grouping: one bracket per registered category (Group A, B, C...), sized to
  // however many teams actually registered under it — nothing hardcoded.
  const matchesByGroup = useMemo(() => {
    const categories = Array.from(new Set(matches.map(m => m.category || 'Open'))).sort((a, b) => a.localeCompare(b));
    return categories.map((category, idx) => ({
      letter: String.fromCharCode(65 + idx),
      category,
      matches: matches.filter(m => (m.category || 'Open') === category),
    }));
  }, [matches]);

  const standings = useMemo(() => {
    const table: Record<string, { name: string; played: number; won: number; lost: number; setsWon: number; setsLost: number; points: number }> = {};
    const ensure = (name: string) => { if (!table[name]) table[name] = { name, played: 0, won: 0, lost: 0, setsWon: 0, setsLost: 0, points: 0 }; };
    matches.filter(m => m.status === 'completed').forEach(m => {
      const p1 = m.player1Name + (m.player1Partner ? ` / ${m.player1Partner}` : '');
      const p2 = m.player2Name ? m.player2Name + (m.player2Partner ? ` / ${m.player2Partner}` : '') : null;
      ensure(p1);
      if (p2) ensure(p2);
      table[p1].played++;
      if (p2) table[p2].played++;
      const p1Won = m.winnerName ? m.winnerName === m.player1Name : m.score.player1Sets > m.score.player2Sets;
      if (p1Won) { table[p1].won++; table[p1].points += 2; if (p2) table[p2].lost++; }
      else { if (p2) { table[p2].won++; table[p2].points += 2; } table[p1].lost++; }
      table[p1].setsWon += m.score.player1Sets; table[p1].setsLost += m.score.player2Sets;
      if (p2) { table[p2].setsWon += m.score.player2Sets; table[p2].setsLost += m.score.player1Sets; }
    });
    return Object.values(table).sort((a, b) => b.points - a.points || b.won - a.won);
  }, [matches]);

  const handleStartMatch = async (match: Match) => {
    try {
      const liveScore = { currentSet: Math.min(MAX_SETS, (match.score?.sets?.length || 0) + 1), player1CurrentScore: 0, player2CurrentScore: 0, server: 'player1' as const };
      const res = await fetch(`/api/tournaments/${match.tournamentId}/matches/${match._id}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'live', winnerName: '', liveScore }),
      });
      const result = await readJson(res);
      fetchMatches(selectedTournament);
      if (!res.ok || !result.success) { setError(result.error || 'Failed to start match'); return; }
      // straight to the scoring sheet: the next thing a scorer does is count the points
      openEditScore({ ...match, status: 'live', winnerName: '', liveScore });
    } catch { setError('Failed to start match'); }
  };

  const handleDeleteMatch = async (matchId: string, tournamentId: string) => {
    if (!confirm('Delete this match?')) return;
    try {
      await fetch(`/api/tournaments/${tournamentId}/matches/${matchId}`, { method: 'DELETE' });
      fetchMatches(selectedTournament);
    } catch { setError('Failed to delete match'); }
  };

  const handleShuffleRound = async (round: string, category?: string) => {
    if (!selectedTournament) return;
    if (!confirm(`Reshuffle teams within "${round}"${category ? ` (Group: ${category})` : ''}? Only scheduled (not yet started) matches will be affected.`)) return;
    try {
      const res = await fetch(`/api/tournaments/${selectedTournament}/shuffle-round`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ round, category }),
      });
      const data = await res.json();
      if (data.success) {
        fetchMatches(selectedTournament);
        alert(data.message);
      } else {
        alert(data.error || 'Failed to shuffle round');
      }
    } catch {
      alert('Failed to shuffle round');
    }
  };

  type ScoreForm = typeof scoreForm;
  const setForm = (next: ScoreForm) => {
    formRef.current = next;
    setScoreForm(next);
  };

  /** Who the sets make the winner (more sets won); '' while they are level */
  const winnerBySets = (f: ScoreForm, sets: ScoreForm['sets'] = f.sets) => {
    const side = winnerSide(cleanSets(sets));
    return side === 'player1' ? f.player1Name : side === 'player2' ? f.player2Name || '' : '';
  };

  /** A changed set list: sets won are counted again and, on a finished match, the winner follows
   *  the sets unless somebody else was chosen by hand */
  const withSets = (f: ScoreForm, sets: ScoreForm['sets']): ScoreForm => {
    const following = !f.winnerName || f.winnerName === winnerBySets(f);
    return { ...f, sets, ...setsWon(sets), winnerName: f.status === 'completed' && following ? winnerBySets(f, sets) : f.winnerName };
  };

  /** What a tap saves: the match is live, with the sheet's sets and the points of the set in play */
  const liveBody = (f: ScoreForm) => ({
    status: 'live' as const,
    winnerName: '',
    score: { player1Sets: f.player1Sets, player2Sets: f.player2Sets, sets: singleScore ? [] : f.sets },
    liveScore: singleScore
      ? { currentSet: 1, player1CurrentScore: f.player1Sets, player2CurrentScore: f.player2Sets, server: 'player1' as const }
      : f.liveScore,
  });

  const sendLive = (job: { url: string; body: any }) => {
    const q = liveSave.current;
    q.waiting.delete(job.url);
    q.waiting.set(job.url, job.body);
    q.failed = null;
    if (q.running) return;
    q.running = (async () => {
      setLiveSaved('saving');
      let ok = true;
      while (q.waiting.size) {
        const [url, body] = q.waiting.entries().next().value as [string, any];
        q.waiting.delete(url);
        try {
          const res = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
          const result = await readJson(res);
          ok = res.ok && Boolean(result.success);
        } catch {
          ok = false;
        }
        // a newer tap for the same match replaces a save that failed; otherwise it can be retried
        if (!ok && !q.waiting.has(url)) q.failed = { url, body };
      }
      q.running = null;
      setLiveSaved(q.failed ? 'failed' : 'saved');
    })();
  };

  /** Before the sheet is saved as a whole: forget a tap still waiting for this match and let the one on its way finish */
  const settleLive = async (url: string) => {
    const q = liveSave.current;
    q.waiting.delete(url);
    if (q.failed?.url === url) q.failed = null;
    if (q.running) await q.running;
  };

  const pushLive = (f: ScoreForm) => {
    if (!editingMatch) return;
    const body = liveBody(f);
    sendLive({ url: `/api/tournaments/${editingMatch.tournamentId}/matches/${editingMatch._id}`, body });
    // the fixtures behind the sheet show the same score
    setMatches((list) => list.map((m) => (m._id === editingMatch._id ? { ...m, status: 'live', winnerName: '', score: { ...m.score, ...body.score }, liveScore: body.liveScore } : m)));
  };

  /** One point more (or one less, to correct a slip) in the set being played — saved at once */
  const livePoint = (side: 'player1' | 'player2', delta: 1 | -1) => {
    const f = formRef.current;
    const key = side === 'player1' ? 'player1CurrentScore' : 'player2CurrentScore';
    const next: ScoreForm = { ...f, liveScore: { ...f.liveScore, [key]: Math.max(0, f.liveScore[key] + delta), ...(delta > 0 ? { server: side } : {}) } };
    setForm(next);
    pushLive(next);
  };

  /** The set is over: its points are filed as that set and the next set starts at 0–0 */
  const endSet = () => {
    const f = formRef.current;
    const sets = fileLiveSet(f.sets, f.liveScore);
    const next: ScoreForm = {
      ...withSets(f, sets),
      liveScore: { ...f.liveScore, currentSet: Math.min(MAX_SETS, sets.length + 1), player1CurrentScore: 0, player2CurrentScore: 0 },
    };
    setForm(next);
    pushLive(next);
  };

  /** "+ Add Set": while points are in play that is the end of the set; otherwise an empty row to type into, as before */
  const addSet = () => {
    const f = formRef.current;
    const level = f.liveScore.player1CurrentScore === f.liveScore.player2CurrentScore;
    if (f.status === 'live' && !singleScore && hasLivePoints(f.liveScore) && !level) {
      endSet();
      return;
    }
    const sets = [...f.sets, { set: f.sets.length + 1, player1Score: 0, player2Score: 0 }];
    const next = withSets(f, sets);
    // a row for the set in play means that set is being written by hand: the next one is in play
    setForm(f.status === 'live' && !hasLivePoints(f.liveScore) ? { ...next, liveScore: { ...f.liveScore, currentSet: Math.min(MAX_SETS, sets.length + 1) } } : next);
  };

  /** Deleting a set; the last one, with no points in play, comes back as the set in play (a set ended by mistake) */
  const removeSet = (idx: number) => {
    const f = formRef.current;
    const row = f.sets[idx];
    const sets = f.sets.filter((_, i) => i !== idx).map((s, i) => ({ ...s, set: i + 1 }));
    let next = withSets(f, sets);
    if (f.status === 'live' && !singleScore) {
      const undo = idx === f.sets.length - 1 && !hasLivePoints(f.liveScore);
      next = {
        ...next,
        liveScore: {
          ...f.liveScore,
          currentSet: Math.min(MAX_SETS, sets.length + 1),
          ...(undo ? { player1CurrentScore: row.player1Score, player2CurrentScore: row.player2Score } : {}),
        },
      };
    }
    setForm(next);
    if (next.status === 'live' && !singleScore) pushLive(next);
  };

  /** The sheet once the match is marked completed: the points in play become their set and the sets name the winner */
  const finishForm = (f: ScoreForm): ScoreForm => {
    const done: ScoreForm = { ...f, status: 'completed' };
    if (singleScore) return done;
    return withSets(done, f.status === 'live' ? fileLiveSet(f.sets, f.liveScore) : f.sets);
  };

  /** "End match": the points in play are the last set, whoever won more sets is the winner */
  const endMatch = async () => {
    const f = formRef.current;
    if (hasLivePoints(f.liveScore) && f.liveScore.player1CurrentScore === f.liveScore.player2CurrentScore) {
      alert('This set is level. Play it out, or correct the points, before ending the match.');
      return;
    }
    const done = finishForm(f);
    if (!done.winnerName) {
      // nothing was scored or the sets are level: the scorer says who won, then saves
      setForm(done);
      alert(done.sets.length ? 'The sets are level — choose the winner below, then press Save.' : 'No points were recorded — choose the winner below, then press Save.');
      return;
    }
    const partner = done.winnerName === done.player1Name ? done.player1Partner : done.player2Partner;
    if (!confirm(`End the match?\n\nWinner: ${done.winnerName}${partner ? ` / ${partner}` : ''}\nScore: ${setsText(done.sets)}`)) return;
    setForm(done);
    await handleUpdateMatchScore(done);
  };

  const liveSavedNote = liveSaved ? (
    <Typography
      variant="caption"
      data-testid="live-saved"
      data-state={liveSaved}
      onClick={liveSaved === 'failed' ? () => liveSave.current.failed && sendLive(liveSave.current.failed) : undefined}
      sx={{ fontWeight: 700, whiteSpace: 'nowrap', color: liveSaved === 'failed' ? 'error.main' : liveSaved === 'saved' ? 'success.main' : 'text.secondary', cursor: liveSaved === 'failed' ? 'pointer' : 'default' }}
    >
      {liveSaved === 'saving' ? 'Saving…' : liveSaved === 'saved' ? 'Saved ✓' : 'Not saved — tap here to try again'}
    </Typography>
  ) : null;

  const openEditScore = (match: Match) => {
    setEditingMatch(match);
    setLiveSaved('');
    setScoreForm({
      round: match.round || '',
      matchNumber: match.matchNumber || 1,
      player1Name: match.player1Name || '',
      player2Name: match.player2Name || '',
      player1Partner: match.player1Partner || '',
      player2Partner: match.player2Partner || '',
      courtNumber: match.courtNumber || '',
      scheduledTime: match.scheduledTime ? new Date(match.scheduledTime).toISOString().slice(0, 16) : '',
      status: match.status,
      player1Sets: match.score.player1Sets,
      player2Sets: match.score.player2Sets,
      sets: match.score.sets || [],
      winnerName: match.winnerName || '',
      duration: match.duration || 0,
      // the set in play; with none recorded it is the one after the sets already filed
      liveScore: {
        currentSet: match.liveScore?.currentSet || Math.min(MAX_SETS, (match.score.sets?.length || 0) + 1),
        player1CurrentScore: match.liveScore?.player1CurrentScore || 0,
        player2CurrentScore: match.liveScore?.player2CurrentScore || 0,
        server: match.liveScore?.server || 'player1'
      }
    });
    setScoreDialog(true);
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'live':
        return 'error';
      case 'completed':
        return 'success';
      case 'ongoing':
        return 'warning';
      default:
        return 'default';
    }
  };

  if (loading) {
    return (
      <Container maxWidth="lg" sx={{ mt: 4, display: 'flex', justifyContent: 'center' }}>
        <CircularProgress />
      </Container>
    );
  }

  return (
    <Container maxWidth="lg" sx={{ mt: 2, mb: 4 }}>
      <Typography variant="h4" fontWeight="bold" gutterBottom>
        {owner ? 'Tournament Management' : 'Tournaments & scores'}
      </Typography>
      {!owner && (
        <Alert severity="info" sx={{ mb: 2 }}>
          Coach view: start matches and enter scores. Creating tournaments, fixtures and reshuffles are done by the admin.
        </Alert>
      )}

      {error && (
        <Alert severity="error" sx={{ mb: 3 }}>
          {error}
        </Alert>
      )}

      {/* Action Buttons */}
      <Stack direction="row" spacing={2} sx={{ mb: 3 }}>
        {owner && (
          <Button
            variant="contained"
            startIcon={<Add />}
            onClick={() => {
              resetTournamentForm();
              setEditingTournament(null);
              setTournamentDialog(true);
            }}
          >
            Create Tournament
          </Button>
        )}
        <Button
          variant="outlined"
          startIcon={<Refresh />}
          onClick={fetchTournaments}
        >
          Refresh
        </Button>
      </Stack>

      {/* Tournament Selection */}
      {tournaments.length > 0 && (
        <FormControl fullWidth sx={{ mb: 3 }}>
          <InputLabel>Select Tournament</InputLabel>
          <Select
            value={selectedTournament}
            onChange={(e) => setSelectedTournament(e.target.value)}
            label="Select Tournament"
          >
            {tournaments.map((tournament) => (
              <MenuItem key={tournament._id} value={tournament._id}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, width: '100%' }}>
                  <Box component="span" sx={{ fontSize: 20, lineHeight: 1 }}>{sportRules(tournament.sport).emoji}</Box>
                  <Box sx={{ flexGrow: 1 }}>
                    <Typography variant="body1">{tournament.name}</Typography>
                    <Typography variant="caption" color="text.secondary">
                      {tournament.venue} • {new Date(tournament.startDate).toLocaleDateString('en-GB')}
                    </Typography>
                  </Box>
                  <Chip 
                    label={tournament.status}
                    color={getStatusColor(tournament.status) as any}
                    size="small"
                  />
                </Box>
              </MenuItem>
            ))}
          </Select>
        </FormControl>
      )}

      {/* Tabs */}
      <Paper sx={{ mb: 3 }}>
        <Tabs
          value={activeTab}
          onChange={(e, newValue) => setActiveTab(newValue)}
          variant="scrollable"
          scrollButtons="auto"
          allowScrollButtonsMobile
        >
          <Tab label="Tournaments" />
          <Tab label="Matches" />
          <Tab label="Live Updates" />
          <Tab label="Registrations" />
        </Tabs>
      </Paper>

      {/* Tab Content */}
      {activeTab === 0 && (
        <TableContainer component={Paper}>
          <Table>
            <TableHead>
              <TableRow>
                <TableCell>Tournament</TableCell>
                <TableCell>Sport</TableCell>
                <TableCell>Type</TableCell>
                <TableCell>Status</TableCell>
                <TableCell>Venue</TableCell>
                <TableCell>Start Date</TableCell>
                <TableCell>Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {tournaments.map((tournament) => (
                <TableRow key={tournament._id}>
                  <TableCell>
                    <Typography variant="body2" fontWeight="medium">
                      {tournament.name}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {tournament.category} • {tournament.maxParticipants} players
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                      <Box component="span" sx={{ fontSize: 16, lineHeight: 1 }}>{sportRules(tournament.sport).emoji}</Box>
                      {tournament.sport}
                    </Box>
                  </TableCell>
                  <TableCell>
                    {tournament.type}
                    <Typography variant="caption" color="text.secondary" component="div">{COMPETITION_LABELS[competitionOf(tournament)]}</Typography>
                  </TableCell>
                  <TableCell>
                    <Chip 
                      label={tournament.status}
                      color={getStatusColor(tournament.status) as any}
                      size="small"
                    />
                  </TableCell>
                  <TableCell>{tournament.venue}</TableCell>
                  <TableCell>
                    {new Date(tournament.startDate).toLocaleDateString('en-GB')}
                  </TableCell>
                  <TableCell>
                    {owner ? (
                      <Stack direction="row" spacing={1}>
                        <IconButton
                          size="small"
                          onClick={() => openEditTournament(tournament)}
                        >
                          <Edit />
                        </IconButton>
                        <IconButton
                          size="small"
                          color="error"
                          onClick={() => handleDeleteTournament(tournament._id)}
                        >
                          <Delete />
                        </IconButton>
                      </Stack>
                    ) : (
                      <Typography variant="caption" color="text.secondary">View only</Typography>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      {activeTab === 1 && selectedTournament && (
        <Box>
          <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 3 }} flexWrap="wrap">
            <Typography variant="h6" fontWeight={700}>Fixtures</Typography>
            {owner && <Button variant="contained" size="small" startIcon={<Add />} onClick={() => { resetMatchForm(); setMatchDialog(true); }}>Add Match</Button>}
            {owner && <Button
              variant="contained"
              color="secondary"
              size="small"
              startIcon={<EmojiEvents />}
              onClick={() => setGenerateDialog(true)}
              data-testid="generate-fixtures"
            >
              Generate Fixtures
            </Button>}
            <Button variant="outlined" size="small" startIcon={<Refresh />} onClick={() => fetchMatches(selectedTournament)}>Refresh</Button>
            {owner && matches.length > 0 && (
              <Button size="small" color="error" variant="outlined" onClick={async () => {
                if (!confirm(`Delete all ${matches.length} matches? This cannot be undone.`)) return;
                await fetch(`/api/tournaments/${selectedTournament}/matches`, { method: 'DELETE' });
                fetchMatches(selectedTournament);
              }}>Clear All Matches</Button>
            )}
            {owner && matchesByGroup.length > 1 && (
              <Button size="small" color="error" variant="outlined" onClick={() => setGroupDelete({ open: true, category: '', busy: false, error: '' })} data-testid="delete-group">
                Delete one group…
              </Button>
            )}
            <ToggleButtonGroup
              size="small"
              value={fixturesView}
              exclusive
              onChange={(e, v) => v && setFixturesView(v)}
              sx={{ ml: 'auto' }}
            >
              <ToggleButton value="bracket"><AccountTree fontSize="small" sx={{ mr: 0.5 }} />Bracket</ToggleButton>
              <ToggleButton value="list"><ViewList fontSize="small" sx={{ mr: 0.5 }} />List</ToggleButton>
            </ToggleButtonGroup>
          </Stack>

          {/* Stats bar */}
          <Grid container spacing={2} sx={{ mb: 3 }}>
            {[
              { label: 'Total', val: matches.length, color: undefined },
              { label: 'Scheduled', val: matches.filter(m => m.status === 'scheduled').length, color: 'info.main' },
              { label: '🔴 Live', val: matches.filter(m => m.status === 'live').length, color: 'error.main' },
              { label: 'Completed', val: matches.filter(m => m.status === 'completed').length, color: 'success.main' },
            ].map(s => (
              <Grid item xs={6} md={3} key={s.label}>
                <Card><CardContent sx={{ py: 1.5 }}>
                  <Typography variant="caption" color="text.secondary">{s.label}</Typography>
                  <Typography variant="h5" fontWeight={800} color={s.color}>{s.val}</Typography>
                </CardContent></Card>
              </Grid>
            ))}
          </Grid>

          {/* Fixtures grouped by round */}
          {Object.keys(matchesByRound).length === 0 && (
            <Alert severity="info">{owner ? 'No matches yet. Click "Generate Fixtures" to draw them from the registrations, or "Add Match" for a single game.' : 'No fixtures yet — the admin draws them from the registrations.'}</Alert>
          )}

          {matchesByGroup.length > 0 && fixturesView === 'bracket' && matchesByGroup.map(({ letter, category, matches: groupMatches }) => (
            <Box key={category} sx={{ mb: 4 }}>
              {(matchesByGroup.length > 1 || Boolean(groupContents(category, fixtureGroups))) && (
                <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
                  <Typography variant="subtitle1" fontWeight={800} data-testid="group-heading">
                    Group {letter} <Typography component="span" variant="body2" color="text.secondary">— {category}{groupContents(category, fixtureGroups) ? ` (${groupContents(category, fixtureGroups)})` : ''} ({groupMatches.length} match{groupMatches.length !== 1 ? 'es' : ''})</Typography>
                  </Typography>
                  {owner && matchesByGroup.length > 1 && (
                    <Button size="small" color="error" onClick={() => setGroupDelete({ open: true, category, busy: false, error: '' })} sx={{ ml: 'auto', flexShrink: 0 }} aria-label={`Delete the fixtures of ${category}`}>
                      Delete group
                    </Button>
                  )}
                </Stack>
              )}
              {groupMatches.some((m) => m.stage === 'league') && (
                <LeagueTable
                  matches={groupMatches}
                  qualifiers={currentTournament?.format === 'league_knockout' ? qualifierCount(currentTournament?.qualifiers, new Set(groupMatches.filter((m) => m.stage === 'league').flatMap((m) => [m.player1Name, m.player2Name])).size) : 0}
                  title="League table"
                  sport={currentTournament?.sport}
                />
              )}
              {groupMatches.some((m) => m.stage !== 'league') && (
                <Paper variant="outlined" sx={{ p: 2, bgcolor: '#fafafa' }}>
                  {hasLeague && <Typography variant="subtitle2" fontWeight={800} sx={{ mb: 1 }}>Knockout — fills from the league table when every league match is done</Typography>}
                  <TournamentBracket
                    matches={groupMatches.filter((m) => m.stage !== 'league') as any}
                    isAdmin={owner}
                    onMatchClick={(m) => openEditScore(m as unknown as Match)}
                    onShuffleRound={(round) => handleShuffleRound(round, category)}
                    clubOf={clubOf}
                  />
                </Paper>
              )}
              {hasLeague && (
                <Alert severity="info" sx={{ mt: 2 }}>
                  League fixtures are in the <strong>List</strong> view, by matchday — tap a match there to enter the score.
                </Alert>
              )}
            </Box>
          ))}

          {Object.keys(matchesByRound).length > 0 && fixturesView === 'list' && Object.entries(matchesByRound).map(([round, roundMatches]) => (
            <Box key={round} sx={{ mb: 4 }}>
              <Box sx={{ bgcolor: 'primary.main', color: 'white', px: 2, py: 1, borderRadius: 1, mb: 2, display: 'flex', alignItems: 'center', gap: 1 }}>
                <EmojiEvents fontSize="small" />
                <Typography variant="subtitle1" fontWeight={700}>{round}</Typography>
                <Typography variant="caption" sx={{ opacity: 0.8, ml: 'auto' }}>{roundMatches.length} match{roundMatches.length !== 1 ? 'es' : ''}</Typography>
              </Box>
              <Grid container spacing={2}>
                {roundMatches.map(match => {
                  const isLive = match.status === 'live';
                  const isDone = match.status === 'completed';
                  const regIdx1 = registeredPlayers.findIndex(p => p.name === match.player1Name);
                  const regIdx2 = registeredPlayers.findIndex(p => p.name === match.player2Name);
                  const id1 = regIdx1 >= 0 ? registeredPlayers[regIdx1].id : null;
                  const id2 = regIdx2 >= 0 ? registeredPlayers[regIdx2].id : null;
                  const p1display = id1 ? `${id1} (${match.player1Name || 'TBD'})` : (match.player1Name || 'TBD');
                  const p2display = id2 ? `${id2} (${match.player2Name})` : (match.player2Name || 'TBD');
                  const p1label = p1display + (match.player1Partner ? ` / ${match.player1Partner}` : '');
                  const p2label = p2display + (match.player2Partner ? ` / ${match.player2Partner}` : '');
                  const club1 = clubOf(match.player1Name, match.player1Partner);
                  const club2 = clubOf(match.player2Name, match.player2Partner);
                  return (
                    <Grid item xs={12} md={6} lg={4} key={match._id}>
                      <Card sx={{
                        border: isLive ? '2px solid #f44336' : isDone ? '1px solid #4caf50' : '1px solid #e0e0e0',
                        borderRadius: 2,
                        position: 'relative',
                        overflow: 'visible',
                      }}>
                        {isLive && (
                          <Box sx={{ position: 'absolute', top: -10, right: 10, bgcolor: 'error.main', color: 'white', px: 1, py: 0.3, borderRadius: 1, fontSize: '0.7rem', fontWeight: 700, animation: 'pulse 1.5s infinite' }}>
                            ● LIVE
                          </Box>
                        )}
                        <CardContent sx={{ pb: 1 }}>
                          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
                            <Typography variant="caption" color="text.secondary">#{match.matchNumber} · {match.courtNumber ? `Court ${match.courtNumber}` : 'Court TBD'}</Typography>
                            <Chip size="small" label={match.status} color={getStatusColor(match.status) as any} />
                          </Stack>

                          {/* Score row */}
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, my: 1 }}>
                            <Box sx={{ flex: 1, textAlign: 'center' }}>
                              <Typography variant="body2" fontWeight={isDone && match.winnerName === match.player1Name ? 800 : 400}
                                sx={{ color: isDone && match.winnerName === match.player1Name ? 'success.main' : 'text.primary' }}>
                                {p1label}
                              </Typography>
                              {club1 && <Typography variant="caption" color="text.secondary" component="div" data-testid="match-club">{club1}</Typography>}
                            </Box>
                            <Box sx={{ textAlign: 'center', minWidth: 60 }}>
                              {isDone && (
                                <Typography variant="h6" fontWeight={700}>
                                  {match.score.player1Sets} – {match.score.player2Sets}
                                </Typography>
                              )}
                              {isLive && match.liveScore && (
                                <Typography variant="h6" fontWeight={700} color="error.main">
                                  {match.liveScore.player1CurrentScore} – {match.liveScore.player2CurrentScore}
                                </Typography>
                              )}
                              {!isDone && !isLive && <Typography variant="body2" color="text.secondary">vs</Typography>}
                            </Box>
                            <Box sx={{ flex: 1, textAlign: 'center' }}>
                              <Typography variant="body2" fontWeight={isDone && match.winnerName === match.player2Name ? 800 : 400}
                                sx={{ color: isDone && match.winnerName === match.player2Name ? 'success.main' : 'text.primary' }}>
                                {p2label}
                              </Typography>
                              {club2 && <Typography variant="caption" color="text.secondary" component="div" data-testid="match-club">{club2}</Typography>}
                            </Box>
                          </Box>

                          {/* Set-by-set scores */}
                          {(isDone || isLive) && match.score.sets?.length > 0 && (
                            <Stack direction="row" spacing={0.5} justifyContent="center" sx={{ mb: 1 }}>
                              {match.score.sets.map(s => (
                                <Chip key={s.set} size="small" variant="outlined" label={`${s.player1Score}-${s.player2Score}`} sx={{ fontSize: '0.7rem' }} />
                              ))}
                            </Stack>
                          )}

                          {match.scheduledTime && !isDone && (
                            <Typography variant="caption" color="text.secondary" display="block" textAlign="center">
                             {new Date(match.scheduledTime).toLocaleString('en-GB', {
                                timeZone: 'Asia/Kolkata',
                                day: '2-digit',
                                month: 'short',
                                hour: '2-digit',
                                minute: '2-digit',
                                timeZoneName: 'short',
                              })}   
                              </Typography>
                          )}
                        </CardContent>

                        {/* Action buttons */}
                        <Box sx={{ px: 2, pb: 1.5, display: 'flex', gap: 1 }}>
                          {match.status === 'scheduled' && (
                            <Button size="small" variant="contained" color="warning" fullWidth onClick={() => handleStartMatch(match)}>
                              ▶ Start Match
                            </Button>
                          )}
                          {isLive && (
                            <Button size="small" variant="contained" color="error" fullWidth onClick={() => openEditScore(match)}>
                              Update Score
                            </Button>
                          )}
                          {isDone && (
                            <Button size="small" variant="outlined" fullWidth onClick={() => openEditScore(match)}>
                              Edit Result
                            </Button>
                          )}
                          <IconButton size="small" onClick={() => openEditScore(match)}><Edit fontSize="small" /></IconButton>
                          {owner && <IconButton size="small" color="error" onClick={() => handleDeleteMatch(match._id, match.tournamentId)}><Delete fontSize="small" /></IconButton>}
                        </Box>
                      </Card>
                    </Grid>
                  );
                })}
              </Grid>
            </Box>
          ))}

          {/* Standings */}
          {standings.length > 0 && !hasLeague && (
            <Box sx={{ mt: 4 }}>
              <Typography variant="h6" fontWeight={700} sx={{ mb: 2 }}>🏆 Current Standings</Typography>
              <TableContainer component={Paper}>
                <Table size="small">
                  <TableHead>
                    <TableRow sx={{ bgcolor: 'primary.main' }}>
                      {['Rank', 'Player / Pair', 'P', 'W', 'L', 'Sets W-L', 'Pts'].map(h => (
                        <TableCell key={h} sx={{ color: 'white', fontWeight: 700 }}>{h}</TableCell>
                      ))}
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {standings.map((row, idx) => (
                      <TableRow key={row.name} sx={{ bgcolor: idx === 0 ? 'rgba(255,215,0,0.1)' : 'inherit' }}>
                        <TableCell><strong>{idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `#${idx + 1}`}</strong></TableCell>
                        <TableCell><strong>{row.name}</strong></TableCell>
                        <TableCell>{row.played}</TableCell>
                        <TableCell sx={{ color: 'success.main', fontWeight: 700 }}>{row.won}</TableCell>
                        <TableCell sx={{ color: 'error.main' }}>{row.lost}</TableCell>
                        <TableCell>{row.setsWon}-{row.setsLost}</TableCell>
                        <TableCell><Chip size="small" label={row.points} color={idx === 0 ? 'warning' : 'default'} sx={{ fontWeight: 800 }} /></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </Box>
          )}
        </Box>
      )}

      {activeTab === 3 && (
        <Stack spacing={2.5}>
          {regAlert && <Alert severity={regAlert.type}>{regAlert.message}</Alert>}

          <Grid container spacing={2}>
            {[{ label: 'Total', val: regSummary.total, color: undefined }, { label: 'Pay Now', val: regSummary.payNow, color: undefined }, { label: 'Pay Later', val: regSummary.payLater, color: undefined }, { label: 'Completed', val: regSummary.completed, color: 'success.main' }, { label: 'Pending', val: regSummary.pending, color: 'warning.main' }].map((s) => (
              <Grid item xs={6} md={2.4} key={s.label}>
                <Card><CardContent>
                  <Typography variant="caption">{s.label}</Typography>
                  <Typography variant="h5" fontWeight={800} color={s.color}>{s.val}</Typography>
                </CardContent></Card>
              </Grid>
            ))}
          </Grid>

          <Paper sx={{ p: 2 }}>
            <Grid container spacing={2}>
              <Grid item xs={12} md={3}>
                <FormControl fullWidth size="small">
                  <InputLabel>Tournament</InputLabel>
                  <Select value={regFilters.tournamentId} label="Tournament" onChange={(e) => setRegFilters((p) => ({ ...p, tournamentId: String(e.target.value) }))}>
                    <MenuItem value="all">All Tournaments</MenuItem>
                    {tournaments.map((t) => <MenuItem key={t._id} value={t._id}>{t.name}</MenuItem>)}
                  </Select>
                </FormControl>
              </Grid>
              <Grid item xs={12} md={2}>
                <FormControl fullWidth size="small">
                  <InputLabel>Payment Choice</InputLabel>
                  <Select value={regFilters.paymentChoice} label="Payment Choice" onChange={(e) => setRegFilters((p) => ({ ...p, paymentChoice: String(e.target.value) }))}>
                    <MenuItem value="all">All</MenuItem>
                    <MenuItem value="pay_now">Pay Now</MenuItem>
                    <MenuItem value="pay_later">Pay Later</MenuItem>
                  </Select>
                </FormControl>
              </Grid>
              <Grid item xs={12} md={2}>
                <FormControl fullWidth size="small">
                  <InputLabel>Payment Status</InputLabel>
                  <Select value={regFilters.paymentStatus} label="Payment Status" onChange={(e) => setRegFilters((p) => ({ ...p, paymentStatus: String(e.target.value) }))}>
                    <MenuItem value="all">All</MenuItem>
                    <MenuItem value="completed">Completed</MenuItem>
                    <MenuItem value="pending">Pending</MenuItem>
                    <MenuItem value="failed">Failed</MenuItem>
                  </Select>
                </FormControl>
              </Grid>
              <Grid item xs={12} md={2}>
                <FormControl fullWidth size="small">
                  <InputLabel>Source</InputLabel>
                  <Select value={regFilters.source} label="Source" onChange={(e) => setRegFilters((p) => ({ ...p, source: String(e.target.value) }))}>
                    <MenuItem value="all">All</MenuItem>
                    <MenuItem value="public">Public</MenuItem>
                    <MenuItem value="user">User</MenuItem>
                    <MenuItem value="admin">Admin</MenuItem>
                  </Select>
                </FormControl>
              </Grid>
              <Grid item xs={12} md={3}>
                <TextField fullWidth size="small" label="Search name / phone / txn" value={regFilters.search} onChange={(e) => setRegFilters((p) => ({ ...p, search: e.target.value }))} />
              </Grid>
            </Grid>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mt: 2 }}>
              <Button variant="outlined" startIcon={<Refresh />} onClick={fetchRegistrations}>Refresh</Button>
              <Button variant="contained" startIcon={<Download />} onClick={downloadRegCsv} disabled={regExporting}>
                {regExporting ? 'Exporting...' : 'Export CSV'}
              </Button>
              {owner && regRows.length > 0 && regFilters.tournamentId !== 'all' && (
                <Button color="error" variant="outlined" onClick={async () => {
                  if (!confirm(`Delete ALL ${regRows.length} registrations for this tournament? This cannot be undone.`)) return;
                  await fetch(`/api/admin/tournament-registrations?tournamentId=${regFilters.tournamentId}&deleteAll=true`, { method: 'DELETE' });
                  fetchRegistrations();
                }}>Clear All Registrations</Button>
              )}
            </Stack>
          </Paper>

          <TableContainer component={Paper}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Registered</TableCell>
                  <TableCell>Tournament</TableCell>
                  <TableCell>Name</TableCell>
                  <TableCell>Club</TableCell>
                  <TableCell>Partner / Captain</TableCell>
                  <TableCell>Phone</TableCell>
                  <TableCell>Sex</TableCell>
                  <TableCell>Category</TableCell>
                  <TableCell>Format</TableCell>
                  <TableCell>Fee</TableCell>
                  <TableCell>Choice</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell>Transaction ID</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {regLoading ? (
                  <TableRow><TableCell colSpan={14} align="center"><CircularProgress size={24} /></TableCell></TableRow>
                ) : regRows.length === 0 ? (
                  <TableRow><TableCell colSpan={14} align="center">No registrations found</TableCell></TableRow>
                ) : (
                  regRows.map((row) => (
                    <TableRow key={row.id} hover>
                      <TableCell>{row.registeredAt ? new Date(row.registeredAt).toLocaleString('en-GB') : '-'}</TableCell>
                      <TableCell>
                        <Typography variant="body2" fontWeight={700}>{row.tournamentName}</Typography>
                        <Typography variant="caption" color="text.secondary">{row.sport} • {row.venue}</Typography>
                      </TableCell>
                      <TableCell>
                        {row.name}
                        {row.email && <Typography variant="caption" color="text.secondary" display="block">{row.email}</Typography>}
                      </TableCell>
                      <TableCell>{row.clubName || '-'}</TableCell>
                      <TableCell>{row.partnerName || (row.captainName ? `Capt. ${row.captainName}` : '-')}</TableCell>
                      <TableCell>{row.phone}</TableCell>
                      <TableCell>{row.sex}</TableCell>
                      <TableCell>{row.category}</TableCell>
                      <TableCell>{row.eventType}</TableCell>
                      <TableCell>{row.free ? 'Free' : `₹${row.registrationFee}`}</TableCell>
                      <TableCell>
                        {row.free ? '—' : <Chip size="small" color={row.paymentChoice === 'pay_now' ? 'success' : 'warning'} label={row.paymentChoice === 'pay_now' ? 'Pay Now' : 'Pay Later'} />}
                      </TableCell>
                      <TableCell>
                        {row.free
                          ? <Chip size="small" color="success" variant="outlined" label="nothing to pay" />
                          : <Chip size="small" color={row.paymentStatus === 'completed' ? 'success' : row.paymentStatus === 'failed' ? 'error' : 'warning'} label={row.paymentStatus} />}
                      </TableCell>
                      <TableCell>{row.transactionId || '-'}</TableCell>
                      <TableCell>
                        {owner && (
                          <Stack direction="row" spacing={0.5}>
                            <IconButton size="small" onClick={() => handleRegEdit(row)}><Edit fontSize="small" /></IconButton>
                            <IconButton size="small" color="error" onClick={() => handleRegDelete(row.id)}><Delete fontSize="small" /></IconButton>
                          </Stack>
                        )}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </TableContainer>
        </Stack>
      )}

      {activeTab === 2 && (
        <Grid container spacing={2}>
          {matches.filter(m => m.status === 'live').map((match) => (
            <Grid item xs={12} md={6} key={match._id}>
              <Card sx={{ border: '2px solid #f44336' }}>
                <CardContent>
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
                    <Typography variant="h6">
                      Match #{match.matchNumber} - {match.round}
                    </Typography>
                    <Chip label="LIVE" color="error" />
                  </Box>
                  
                  <Typography variant="h5" gutterBottom>
                    {match.player1Name} vs {match.player2Name || 'TBD'}
                  </Typography>
                  
                  {match.liveScore && (
                    <Box sx={{ textAlign: 'center', p: 2, background: '#fff3e0', borderRadius: 1 }}>
                      <Typography variant="h4" color="error.main">
                        {match.liveScore.player1CurrentScore} - {match.liveScore.player2CurrentScore}
                      </Typography>
                      <Typography variant="body2">
                        Set {match.liveScore.currentSet}
                      </Typography>
                    </Box>
                  )}
                  
                  <Button
                    variant="contained"
                    fullWidth
                    sx={{ mt: 2 }}
                    onClick={() => openEditScore(match)}
                  >
                    Update Score
                  </Button>
                </CardContent>
              </Card>
            </Grid>
          ))}
          
          {matches.filter(m => m.status === 'live').length === 0 && (
            <Grid item xs={12}>
              <Alert severity="info">No live matches at the moment</Alert>
            </Grid>
          )}
        </Grid>
      )}

      {/* Registration Edit Dialog */}
      <Dialog open={regEditDialog} onClose={(_, reason) => { if (reason !== 'backdropClick') setRegEditDialog(false); }} maxWidth="sm" fullWidth>
        <DialogTitle>Edit Registration</DialogTitle>
        <DialogContent>
          {regEditRow && (
            <Grid container spacing={2} sx={{ mt: 0.5 }}>
              <Grid item xs={12} md={6}>
                <TextField fullWidth label="Name" value={regEditRow.name} onChange={(e) => setRegEditRow((p) => p ? { ...p, name: e.target.value } : p)} />
              </Grid>
              <Grid item xs={12} md={6}>
                <TextField fullWidth label="Phone" value={regEditRow.phone === '-' ? '' : regEditRow.phone} onChange={(e) => setRegEditRow((p) => p ? { ...p, phone: e.target.value } : p)} />
              </Grid>
              <Grid item xs={12} md={6}>
                <TextField fullWidth label="Email" type="email" value={regEditRow.email || ''} onChange={(e) => setRegEditRow((p) => p ? { ...p, email: e.target.value } : p)} />
              </Grid>
              <Grid item xs={12} md={6}>
                <TextField fullWidth label="Club name" value={regEditRow.clubName || ''} onChange={(e) => setRegEditRow((p) => p ? { ...p, clubName: e.target.value } : p)} helperText="Academy or club the player represents" />
              </Grid>
              {sportRules(regEditRow.sport).team && (
                <Grid item xs={12} md={6}>
                  <TextField fullWidth label="Captain's name" value={regEditRow.captainName || ''} onChange={(e) => setRegEditRow((p) => p ? { ...p, captainName: e.target.value } : p)} />
                </Grid>
              )}
              <Grid item xs={12} md={6}>
                <TextField fullWidth label="Registration fee" helperText="0 = free entry" type="number" value={Number.isFinite(regEditRow.registrationFee) ? regEditRow.registrationFee : ''} onChange={(e) => setRegEditRow((p) => p ? { ...p, registrationFee: e.target.value === '' ? NaN : Number(e.target.value) } : p)} inputProps={{ min: 0, inputMode: 'numeric' }} InputProps={{ startAdornment: <InputAdornment position="start">₹</InputAdornment> }} />
              </Grid>
              <Grid item xs={12} md={6}>
                <FormControl fullWidth>
                  <InputLabel>Sex</InputLabel>
                  <Select value={regEditRow.sex} label="Sex" onChange={(e) => setRegEditRow((p) => p ? { ...p, sex: e.target.value } : p)}>
                    <MenuItem value="Male">Male</MenuItem>
                    <MenuItem value="Female">Female</MenuItem>
                    <MenuItem value="Other">Other</MenuItem>
                  </Select>
                </FormControl>
              </Grid>
              {sportRules(regEditRow.sport).events.length > 0 && (
                <Grid item xs={12} md={6}>
                  <FormControl fullWidth>
                    <InputLabel>Event</InputLabel>
                    <Select value={regEditRow.eventType} label="Event" onChange={(e) => setRegEditRow((p) => p ? { ...p, eventType: e.target.value } : p)}>
                      {sportRules(regEditRow.sport).events.map((ev) => (
                        <MenuItem key={ev} value={ev}>{ev}</MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                </Grid>
              )}
              {sportRules(regEditRow.sport).partnerEvents.includes(regEditRow.eventType) && (
                <Grid item xs={12}>
                  <TextField fullWidth label="Partner Name" value={regEditRow.partnerName || ''} onChange={(e) => setRegEditRow((p) => p ? { ...p, partnerName: e.target.value } : p)} helperText="Partner for doubles events" />
                </Grid>
              )}
              <Grid item xs={12} md={6}>
                <FormControl fullWidth>
                  <InputLabel>Category</InputLabel>
                  <Select value={regEditRow.category} label="Category" onChange={(e) => setRegEditRow((p) => p ? { ...p, category: e.target.value } : p)}>
                    {Array.from(new Set([...divisionOptions(regEditRow.sport), regEditRow.category].filter((c) => c && c !== '-'))).map((c) => (
                      <MenuItem key={c} value={c}>{c}</MenuItem>
                    ))}
                  </Select>
                </FormControl>
              </Grid>
              <Grid item xs={12} md={6}>
                <FormControl fullWidth>
                  <InputLabel>Payment Choice</InputLabel>
                  <Select value={regEditRow.paymentChoice} label="Payment Choice" onChange={(e) => setRegEditRow((p) => p ? { ...p, paymentChoice: e.target.value as any } : p)}>
                    <MenuItem value="pay_now">Pay Now</MenuItem>
                    <MenuItem value="pay_later">Pay Later</MenuItem>
                  </Select>
                </FormControl>
              </Grid>
              <Grid item xs={12} md={6}>
                <FormControl fullWidth>
                  <InputLabel>Payment Status</InputLabel>
                  <Select value={regEditRow.paymentStatus} label="Payment Status" onChange={(e) => setRegEditRow((p) => p ? { ...p, paymentStatus: e.target.value as any } : p)}>
                    <MenuItem value="pending">Pending</MenuItem>
                    <MenuItem value="completed">Completed</MenuItem>
                    <MenuItem value="failed">Failed</MenuItem>
                  </Select>
                </FormControl>
              </Grid>
              <Grid item xs={12}>
                <TextField fullWidth label="Transaction ID" value={regEditRow.transactionId === '-' ? '' : regEditRow.transactionId} onChange={(e) => setRegEditRow((p) => p ? { ...p, transactionId: e.target.value } : p)} />
              </Grid>
            </Grid>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRegEditDialog(false)}>Cancel</Button>
          <Button variant="contained" onClick={handleRegSave} disabled={regSaving}>{regSaving ? 'Saving...' : 'Save'}</Button>
        </DialogActions>
      </Dialog>

      {generateDialog && currentTournament && (
        <GenerateFixturesDialog
          tournament={currentTournament}
          existing={{
            total: matches.length,
            started: matches.filter((m) => m.status === 'live' || m.status === 'completed').length,
            sets: matchesByGroup.map((g) => ({ name: g.category, total: g.matches.length, started: g.matches.filter((m) => m.status === 'live' || m.status === 'completed').length })),
          }}
          onClose={() => setGenerateDialog(false)}
          onDone={() => {
            fetchMatches(selectedTournament);
            fetchTournaments(); // the grouping it used is kept on the tournament
            fetchRegisteredPlayers(selectedTournament);
          }}
        />
      )}

      {/* Tournament Dialog */}
      <Dialog open={tournamentDialog} onClose={(_, reason) => { if (reason !== 'backdropClick') setTournamentDialog(false); }} maxWidth="md" fullWidth>
        <DialogTitle>
          {editingTournament ? 'Edit Tournament' : 'Create Tournament'}
        </DialogTitle>
        <DialogContent>
          <Grid container spacing={2} sx={{ mt: 1 }}>
            <Grid item xs={12} md={6}>
              <TextField
                fullWidth
                label="Tournament Name"
                value={tournamentForm.name}
                onChange={(e) => setTournamentForm({ ...tournamentForm, name: e.target.value })}
              />
            </Grid>
            <Grid item xs={6} md={3}>
              <FormControl fullWidth>
                <InputLabel>Sport</InputLabel>
                <Select
                  value={tournamentForm.sport}
                  onChange={(e) => {
                    // each sport brings its own entry type, and only football/cricket allow leagues
                    const next = sportRules(e.target.value);
                    setTournamentForm({
                      ...tournamentForm,
                      sport: e.target.value,
                      type: next.type,
                      format: next.formats.includes(tournamentForm.format) ? tournamentForm.format : 'knockout',
                    });
                  }}
                  label="Sport"
                >
                  {SPORT_KEYS.map((k) => (
                    <MenuItem key={k} value={k}>{TOURNAMENT_SPORTS[k].emoji} {TOURNAMENT_SPORTS[k].label}</MenuItem>
                  ))}
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={6} md={3}>
              <FormControl fullWidth>
                <InputLabel>Played as</InputLabel>
                <Select
                  value={tournamentForm.type}
                  onChange={(e) => setTournamentForm({ ...tournamentForm, type: e.target.value })}
                  label="Played as"
                >
                  <MenuItem value="singles">Singles</MenuItem>
                  <MenuItem value="doubles">Doubles</MenuItem>
                  <MenuItem value="team">Team</MenuItem>
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={12} md={6}>
              <FormControl fullWidth>
                <InputLabel>Tournament type</InputLabel>
                <Select
                  value={tournamentForm.competition}
                  onChange={(e) => setTournamentForm({ ...tournamentForm, competition: e.target.value as Competition })}
                  label="Tournament type"
                  inputProps={{ 'aria-label': 'Tournament type' }}
                >
                  {COMPETITIONS.map((c) => (
                    <MenuItem key={c} value={c}>{COMPETITION_LABELS[c]}</MenuItem>
                  ))}
                </Select>
                <FormHelperText>
                  {tournamentForm.competition === 'interclub'
                    ? 'Clubs against each other: the club name is asked at registration, and the draw keeps players of one club apart in the first and second round.'
                    : 'Anyone may enter: the draw keeps players of one club apart in the first round.'}
                </FormHelperText>
              </FormControl>
            </Grid>
            {sportRules(tournamentForm.sport).formats.length > 1 && (
              <>
                <Grid item xs={12} md={6}>
                  <FormControl fullWidth>
                    <InputLabel>Format</InputLabel>
                    <Select
                      value={tournamentForm.format}
                      onChange={(e) => setTournamentForm({ ...tournamentForm, format: e.target.value as TournamentFormat })}
                      label="Format"
                    >
                      {sportRules(tournamentForm.sport).formats.map((f) => (
                        <MenuItem key={f} value={f}>{FORMAT_LABELS[f]}</MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                </Grid>
                {tournamentForm.format !== 'knockout' && (
                  <Grid item xs={12} sm={6} md={3}>
                    <FormControl fullWidth>
                      <InputLabel>Each pair plays</InputLabel>
                      <Select
                        value={tournamentForm.legs}
                        onChange={(e) => setTournamentForm({ ...tournamentForm, legs: Number(e.target.value) })}
                        label="Each pair plays"
                      >
                        <MenuItem value={1}>Once</MenuItem>
                        <MenuItem value={2}>Twice (home & away)</MenuItem>
                      </Select>
                    </FormControl>
                  </Grid>
                )}
                {tournamentForm.format === 'league_knockout' && (
                  <Grid item xs={12} sm={6} md={3}>
                    <FormControl fullWidth>
                      <InputLabel>Teams to knockout</InputLabel>
                      <Select
                        value={tournamentForm.qualifiers}
                        onChange={(e) => setTournamentForm({ ...tournamentForm, qualifiers: Number(e.target.value) })}
                        label="Teams to knockout"
                      >
                        <MenuItem value={2}>Top 2 → Final</MenuItem>
                        <MenuItem value={4}>Top 4 → Semi-finals</MenuItem>
                        <MenuItem value={8}>Top 8 → Quarter-finals</MenuItem>
                      </Select>
                    </FormControl>
                  </Grid>
                )}
              </>
            )}
            <Grid item xs={12}>
              <TextField
                fullWidth
                label="Description"
                multiline
                rows={3}
                value={tournamentForm.description}
                onChange={(e) => setTournamentForm({ ...tournamentForm, description: e.target.value })}
              />
            </Grid>
            <Grid item xs={12} md={6}>
              <TextField
                fullWidth
                label="Venue"
                value={tournamentForm.venue}
                onChange={(e) => setTournamentForm({ ...tournamentForm, venue: e.target.value })}
              />
            </Grid>
            <Grid item xs={12} md={6}>
              <TextField
                fullWidth
                label="Category"
                value={tournamentForm.category}
                onChange={(e) => setTournamentForm({ ...tournamentForm, category: e.target.value })}
              />
            </Grid>
            <Grid item xs={6} md={3}>
              <TextField
                fullWidth
                label="Registration Fee"
                type="number"
                value={tournamentForm.registrationFee}
                onChange={(e) => setTournamentForm({ ...tournamentForm, registrationFee: Math.max(0, parseInt(e.target.value) || 0) })}
                inputProps={{ min: 0, inputMode: 'numeric' }}
                InputProps={{ startAdornment: <InputAdornment position="start">₹</InputAdornment> }}
                helperText={tournamentForm.registrationFee > 0 ? '0 = free entry' : 'Free entry: nobody is asked to pay'}
              />
            </Grid>
            <Grid item xs={6} md={3}>
              <TextField
                fullWidth
                label="Prize Pool"
                type="number"
                value={tournamentForm.prizePool}
                onChange={(e) => setTournamentForm({ ...tournamentForm, prizePool: parseInt(e.target.value) || 0 })}
              />
            </Grid>
            <Grid item xs={12} md={6}>
              <TextField
                fullWidth
                label="Max Participants"
                type="number"
                value={tournamentForm.maxParticipants}
                onChange={(e) => setTournamentForm({ ...tournamentForm, maxParticipants: parseInt(e.target.value) || 32 })}
              />
            </Grid>
            <Grid item xs={12} md={6}>
              <TextField
                fullWidth
                label="Start Date"
                type="datetime-local"
                value={tournamentForm.startDate}
                onChange={(e) => setTournamentForm({ ...tournamentForm, startDate: e.target.value })}
                InputLabelProps={{ shrink: true }}
              />
            </Grid>
            <Grid item xs={12} md={6}>
              <TextField
                fullWidth
                label="End Date"
                type="datetime-local"
                value={tournamentForm.endDate}
                onChange={(e) => setTournamentForm({ ...tournamentForm, endDate: e.target.value })}
                InputLabelProps={{ shrink: true }}
              />
            </Grid>
            <Grid item xs={12} md={6}>
              <TextField
                fullWidth
                label="Registration Deadline"
                type="datetime-local"
                value={tournamentForm.registrationDeadline}
                onChange={(e) => setTournamentForm({ ...tournamentForm, registrationDeadline: e.target.value })}
                InputLabelProps={{ shrink: true }}
              />
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setTournamentDialog(false)}>Cancel</Button>
          <Button 
            variant="contained" 
            onClick={editingTournament ? handleUpdateTournament : handleCreateTournament}
          >
            {editingTournament ? 'Update' : 'Create'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Match Dialog */}
      <Dialog open={matchDialog} onClose={(_, reason) => { if (reason !== 'backdropClick') setMatchDialog(false); }} maxWidth="md" fullWidth>
        <DialogTitle>Create Match</DialogTitle>
        <DialogContent>
          <Grid container spacing={2} sx={{ mt: 1 }}>
            <Grid item xs={12} md={6}>
              <FormControl fullWidth>
                <InputLabel>Round</InputLabel>
                <Select value={matchForm.round} label="Round" onChange={(e) => setMatchForm({ ...matchForm, round: e.target.value })}>
                  {['Group Stage', 'Round of 16', 'Quarter Final', 'Semi Final', 'Final'].map(r => <MenuItem key={r} value={r}>{r}</MenuItem>)}
                  <MenuItem value="custom">Custom...</MenuItem>
                </Select>
              </FormControl>
              {matchForm.round === 'custom' && (
                <TextField fullWidth sx={{ mt: 1 }} label="Custom Round Name" onChange={(e) => setMatchForm({ ...matchForm, round: e.target.value })} />
              )}
            </Grid>
            <Grid item xs={12} md={6}>
              <TextField fullWidth label="Match Number" type="number" value={matchForm.matchNumber}
                onChange={(e) => setMatchForm({ ...matchForm, matchNumber: parseInt(e.target.value) || 1 })} />
            </Grid>

            {registeredPlayers.length > 0 ? (
              <>
                <Grid item xs={12}>
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ display: 'block', mb: 0.5 }}
                  >
                    Team 1
                  </Typography>

                  <FormControl fullWidth>
                    <InputLabel>Select Player / Pair (Team 1)</InputLabel>

                    <Select
                      value={
                        registeredPlayers.find(
                          p => p.name === matchForm.player1Name
                        )?.id || ''
                      }
                      label="Select Player / Pair (Team 1)"
                      onChange={(e) => {
                        const selectedId = e.target.value;

                        const p = registeredPlayers.find(
                          r => r.id === selectedId
                        );

                        setMatchForm({
                          ...matchForm,
                          player1Name: p?.name || '',
                          player1Partner: p?.partner || '',
                        });
                      }}
                    >
                      {registeredPlayers.map((p) => (
                        <MenuItem key={p.id} value={p.id}>
                          {p.label}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                </Grid>
                <Grid item xs={12}>
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ display: 'block', mb: 0.5 }}
                  >
                    Team 2
                  </Typography>

                  <FormControl fullWidth>
                    <InputLabel>Select Player / Pair (Team 2)</InputLabel>

                    <Select
                      value={
                        registeredPlayers.find(
                          p => p.name === matchForm.player2Name
                        )?.id || ''
                      }
                      label="Select Player / Pair (Team 2)"
                      onChange={(e) => {
                        const selectedId = e.target.value;

                        const p = registeredPlayers.find(
                          r => r.id === selectedId
                        );

                        setMatchForm({
                          ...matchForm,
                          player2Name: p?.name || '',
                          player2Partner: p?.partner || '',
                        });
                      }}
                    >
                      <MenuItem value="">TBD</MenuItem>

                      {registeredPlayers.map((p) => (
                        <MenuItem key={p.id} value={p.id}>
                          {p.label}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                </Grid>
                
              </>
            ) : (
              <>
                <Grid item xs={12} md={6}>
                  <TextField fullWidth label="Player 1 Name" value={matchForm.player1Name} onChange={(e) => setMatchForm({ ...matchForm, player1Name: e.target.value })} />
                </Grid>
                <Grid item xs={12} md={6}>
                  <TextField fullWidth label="Player 1 Partner" value={matchForm.player1Partner} onChange={(e) => setMatchForm({ ...matchForm, player1Partner: e.target.value })} />
                </Grid>
                <Grid item xs={12} md={6}>
                  <TextField fullWidth label="Player 2 Name" value={matchForm.player2Name} onChange={(e) => setMatchForm({ ...matchForm, player2Name: e.target.value })} />
                </Grid>
                <Grid item xs={12} md={6}>
                  <TextField fullWidth label="Player 2 Partner" value={matchForm.player2Partner} onChange={(e) => setMatchForm({ ...matchForm, player2Partner: e.target.value })} />
                </Grid>
              </>
            )}

            <Grid item xs={12} md={6}>
              <TextField fullWidth label="Court Number" value={matchForm.courtNumber} onChange={(e) => setMatchForm({ ...matchForm, courtNumber: e.target.value })} />
            </Grid>
            <Grid item xs={12} md={6}>
              <TextField fullWidth label="Scheduled Time" type="datetime-local" value={matchForm.scheduledTime}
                onChange={(e) => setMatchForm({ ...matchForm, scheduledTime: e.target.value })} InputLabelProps={{ shrink: true }} />
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setMatchDialog(false)}>Cancel</Button>
          <Button variant="contained" onClick={handleCreateMatch}>Create Match</Button>
        </DialogActions>
      </Dialog>

      {/* Delete one group's fixtures */}
      <Dialog open={groupDelete.open} onClose={() => !groupDelete.busy && setGroupDelete((d) => ({ ...d, open: false }))} maxWidth="xs" fullWidth data-testid="delete-group-dialog">
        <DialogTitle>Delete one group&apos;s fixtures</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            Choose the group. Only its matches are deleted — the other groups and all registrations stay as they are.
          </Typography>
          <RadioGroup value={groupDelete.category} onChange={(e) => setGroupDelete((d) => ({ ...d, category: e.target.value, error: '' }))}>
            {matchesByGroup.map((g) => {
              const played = g.matches.filter((m) => m.status === 'live' || m.status === 'completed').length;
              return (
                <FormControlLabel
                  key={g.category}
                  value={g.category}
                  control={<Radio size="small" />}
                  data-testid="delete-group-row"
                  label={
                    <Typography variant="body2">
                      <strong>Group {g.letter} — {g.category}</strong>
                      <Typography component="span" variant="caption" color="text.secondary"> · {g.matches.length} match{g.matches.length === 1 ? '' : 'es'}{played ? `, ${played} live or finished` : ''}</Typography>
                    </Typography>
                  }
                />
              );
            })}
          </RadioGroup>
          {(() => {
            const g = matchesByGroup.find((x) => x.category === groupDelete.category);
            if (!g) return null;
            const played = g.matches.filter((m) => m.status === 'live' || m.status === 'completed').length;
            return (
              <Alert severity={played ? 'error' : 'warning'} sx={{ mt: 1.5 }} data-testid="delete-group-warning">
                All {g.matches.length} match{g.matches.length === 1 ? '' : 'es'} of <strong>{g.category}</strong> will be deleted.
                {played > 0 && ` ${played} of them ${played === 1 ? 'is' : 'are'} live or finished — the scores and results will be lost.`}
                {' '}Its registrations stay in this tournament. This cannot be undone.
              </Alert>
            );
          })()}
          {groupDelete.error && <Alert severity="error" sx={{ mt: 1.5 }}>{groupDelete.error}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setGroupDelete((d) => ({ ...d, open: false }))} disabled={groupDelete.busy}>Cancel</Button>
          <Button
            variant="contained"
            color="error"
            disabled={groupDelete.busy || !matchesByGroup.some((g) => g.category === groupDelete.category)}
            data-testid="delete-group-go"
            onClick={async () => {
              const g = matchesByGroup.find((x) => x.category === groupDelete.category);
              if (!g) return;
              setGroupDelete((d) => ({ ...d, busy: true, error: '' }));
              try {
                const res = await fetch(`/api/tournaments/${selectedTournament}/matches?category=${encodeURIComponent(g.category)}`, { method: 'DELETE' });
                const result = await readJson(res);
                if (!res.ok || !result.success) throw new Error(result.error || 'Could not delete the group');
                setGroupDelete({ open: false, category: '', busy: false, error: '' });
                fetchMatches(selectedTournament);
              } catch (e: any) {
                setGroupDelete((d) => ({ ...d, busy: false, error: e.message || 'Could not delete the group' }));
              }
            }}
          >
            {(() => {
              const g = matchesByGroup.find((x) => x.category === groupDelete.category);
              return g ? `Delete ${g.matches.length} match${g.matches.length === 1 ? '' : 'es'}` : 'Delete';
            })()}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Score Dialog */}
<Dialog
  open={scoreDialog}
  onClose={(_, reason) => {
    if (reason !== 'backdropClick') setScoreDialog(false);
  }}
  maxWidth="sm"
  fullWidth
>
  <DialogTitle>
    {scoreForm.status === 'live'
      ? '🔴 Update Live Score'
      : scoreForm.status === 'completed'
        ? '✅ Edit Result'
        : '📋 Match Details'}

    {editingMatch && (
      <Typography
        variant="subtitle2"
        color="text.secondary"
        sx={{ mt: 0.5 }}
      >
        {scoreForm.player1Name}
        {scoreForm.player1Partner
          ? ` / ${scoreForm.player1Partner}`
          : ''}

        {' vs '}

        {scoreForm.player2Name || 'TBD'}
        {scoreForm.player2Partner
          ? ` / ${scoreForm.player2Partner}`
          : ''}
      </Typography>
    )}
  </DialogTitle>

  <DialogContent>
    <Grid container spacing={2} sx={{ mt: 0.5 }}>

      {/* =========================
          MATCH INFORMATION — the fixture itself (who, which round, court, time) is the owner's;
          a coach sees it in the title and only fills in the score sheet below
      ========================== */}
      {!owner && (
        <Grid item xs={12}>
          <Typography variant="caption" color="text.secondary">
            #{scoreForm.matchNumber} · {scoreForm.round}{scoreForm.courtNumber ? ` · Court ${scoreForm.courtNumber}` : ''} — players, round, court and time are set by the admin.
          </Typography>
        </Grid>
      )}
      {owner && (<>
      <Grid item xs={12}>
        <Typography variant="subtitle2" fontWeight={700}>
          Match Information
        </Typography>
      </Grid>

      {/* Round */}
      <Grid item xs={12} md={6}>
        <TextField
          fullWidth
          size="small"
          label="Round"
          value={scoreForm.round}
          onChange={(e) =>
            setScoreForm(f => ({
              ...f,
              round: e.target.value,
            }))
          }
        />
      </Grid>

      {/* Match Number */}
      <Grid item xs={12} md={6}>
        <TextField
          fullWidth
          size="small"
          label="Match Number"
          type="number"
          value={scoreForm.matchNumber}
          onChange={(e) =>
            setScoreForm(f => ({
              ...f,
              matchNumber: parseInt(e.target.value) || 1,
            }))
          }
        />
      </Grid>

      {/* =========================
          TEAM 1 DROPDOWN
      ========================== */}
      <Grid item xs={12} md={6}>
        <FormControl fullWidth size="small">
          <InputLabel>Select Player / Pair (Team 1)</InputLabel>

          <Select
            value={
              registeredPlayers.find(
                p =>
                  p.name === scoreForm.player1Name &&
                  (p.partner || '') ===
                    (scoreForm.player1Partner || '')
              )?.id || ''
            }
            label="Select Player / Pair (Team 1)"
            onChange={(e) => {
              const selectedId = e.target.value;

              const p = registeredPlayers.find(
                r => r.id === selectedId
              );

              setScoreForm(f => ({
                ...f,
                player1Name: p?.name || '',
                player1Partner: p?.partner || '',
              }));
            }}
          >
            {registeredPlayers.map((p) => (
              <MenuItem key={p.id} value={p.id}>
                {p.label}
              </MenuItem>
            ))}
          </Select>
        </FormControl>
      </Grid>

      {/* =========================
          TEAM 2 DROPDOWN
      ========================== */}
      <Grid item xs={12} md={6}>
        <FormControl fullWidth size="small">
          <InputLabel>Select Player / Pair (Team 2)</InputLabel>

          <Select
            value={
              registeredPlayers.find(
                p =>
                  p.name === scoreForm.player2Name &&
                  (p.partner || '') ===
                    (scoreForm.player2Partner || '')
              )?.id || ''
            }
            label="Select Player / Pair (Team 2)"
            onChange={(e) => {
              const selectedId = e.target.value;

              const p = registeredPlayers.find(
                r => r.id === selectedId
              );

              setScoreForm(f => ({
                ...f,
                player2Name: p?.name || '',
                player2Partner: p?.partner || '',
              }));
            }}
          >
            <MenuItem value="">
              TBD
            </MenuItem>

            {registeredPlayers.map((p) => (
              <MenuItem key={p.id} value={p.id}>
                {p.label}
              </MenuItem>
            ))}
          </Select>
        </FormControl>
      </Grid>

      {/* Court Number */}
      <Grid item xs={12} md={6}>
        <TextField
          fullWidth
          size="small"
          label="Court Number"
          value={scoreForm.courtNumber}
          onChange={(e) =>
            setScoreForm(f => ({
              ...f,
              courtNumber: e.target.value,
            }))
          }
        />
      </Grid>

      {/* Scheduled Date & Time */}
      <Grid item xs={12} md={6}>
        <TextField
          fullWidth
          size="small"
          label="Scheduled Date & Time"
          type="datetime-local"
          value={scoreForm.scheduledTime}
          onChange={(e) =>
            setScoreForm(f => ({
              ...f,
              scheduledTime: e.target.value,
            }))
          }
          InputLabelProps={{
            shrink: true,
          }}
        />
      </Grid>

      <Grid item xs={12}>
        <Divider sx={{ my: 0.5 }} />
      </Grid>
      </>)}

      {/* =========================
          MATCH STATUS
      ========================== */}
      <Grid item xs={12}>
        <FormControl fullWidth size="small">
          <InputLabel>Match Status</InputLabel>

          <Select
            value={scoreForm.status}
            onChange={(e) => {
              const status = e.target.value as ScoreForm['status'];
              // marked completed: the points in play become their set and the sets name the winner
              setForm(status === 'completed' ? finishForm(formRef.current) : { ...formRef.current, status });
            }}
            label="Match Status"
          >
            <MenuItem value="scheduled">
              Scheduled
            </MenuItem>

            <MenuItem value="live">
              🔴 Live
            </MenuItem>

            <MenuItem value="completed">
              ✅ Completed
            </MenuItem>

            {owner && (
              <MenuItem value="cancelled">
                Cancelled
              </MenuItem>
            )}
          </Select>
        </FormControl>
      </Grid>

      {/* =========================
          GOALS / RUNS / POINTS (live and final)
      ========================== */}
      {singleScore && (scoreForm.status === 'live' || scoreForm.status === 'completed') && (
        <>
          <Grid item xs={12}>
            <Typography variant="subtitle2" fontWeight={700} color={scoreForm.status === 'live' ? 'error.main' : undefined}>
              {SCORE_LABEL[rules.scoring]}{editingMatch?.stage === 'league' ? ` · league match (${drawWord.toLowerCase()}s allowed)` : rules.scoring === 'points' ? ' · bout' : ' · knockout match'}
            </Typography>
            {scoreForm.status === 'live' && (
              <Typography variant="caption" color="text.secondary" component="div">
                Every change is saved and shows on the public page within a few seconds. {liveSavedNote}
              </Typography>
            )}
          </Grid>
          {(['player1', 'player2'] as const).map((side) => {
            const key = side === 'player1' ? 'player1Sets' : 'player2Sets';
            const setGoals = (v: number) => {
              const f = formRef.current;
              const next = { ...f, [key]: Math.max(0, v) } as ScoreForm;
              // winner follows the goals; a level knockout game needs a winner picked (penalties)
              const g1 = side === 'player1' ? Math.max(0, v) : f.player1Sets;
              const g2 = side === 'player2' ? Math.max(0, v) : f.player2Sets;
              next.winnerName = g1 > g2 ? f.player1Name : g2 > g1 ? f.player2Name || '' : editingMatch?.stage === 'league' ? '' : f.winnerName;
              setForm(next);
              // while the match is live every change is saved, so the public page follows
              if (next.status === 'live') pushLive(next);
            };
            return (
              <Grid item xs={6} key={side}>
                <Typography variant="caption" noWrap display="block">{scoreForm[`${side}Name`] || (side === 'player1' ? 'Team 1' : 'Team 2')}</Typography>
                <Stack direction="row" alignItems="center" spacing={1}>
                  <IconButton size="small" aria-label="One goal less" onClick={() => setGoals(scoreForm[key] - 1)}>−</IconButton>
                  <Typography variant="h4" fontWeight={800} sx={{ minWidth: 40, textAlign: 'center' }}>{scoreForm[key]}</Typography>
                  <IconButton size="small" aria-label="One goal more" onClick={() => setGoals(scoreForm[key] + 1)}>+</IconButton>
                </Stack>
              </Grid>
            );
          })}
        </>
      )}

      {/* =========================
          LIVE SCORE ENTRY
      ========================== */}
      {scoreForm.status === 'live' && !singleScore && (
        <>
          <Grid item xs={12}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
              <Typography variant="subtitle2" fontWeight={700} color="error.main">
                Set {scoreForm.liveScore.currentSet || scoreForm.sets.length + 1} — tap +1 for every point
              </Typography>
              {liveSavedNote}
            </Stack>
            <Typography variant="caption" color="text.secondary">
              Each tap is saved and shows on the public page within a few seconds.
            </Typography>
          </Grid>

          {(['player1', 'player2'] as const).map((side) => {
            const points = side === 'player1' ? scoreForm.liveScore.player1CurrentScore : scoreForm.liveScore.player2CurrentScore;
            const name = (side === 'player1' ? scoreForm.player1Name : scoreForm.player2Name) || (side === 'player1' ? 'Player 1' : 'Player 2');
            const serving = scoreForm.liveScore.server === side && hasLivePoints(scoreForm.liveScore);
            return (
              <Grid item xs={6} key={side}>
                <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 2, p: 1, textAlign: 'center' }} data-testid={`live-${side}`}>
                  <Typography variant="body2" fontWeight={700} noWrap>
                    {name}{serving ? ' 🏸' : ''}
                  </Typography>
                  <Typography fontWeight={900} data-testid={`live-${side}-points`} sx={{ fontSize: '3rem', lineHeight: 1.15, color: 'error.main', fontVariantNumeric: 'tabular-nums' }}>
                    {points}
                  </Typography>
                  <Stack direction="row" spacing={1}>
                    <Button variant="outlined" color="inherit" onClick={() => livePoint(side, -1)} disabled={points === 0} aria-label={`One point less for ${name}`} data-testid={`live-${side}-minus`} sx={{ minWidth: 48, px: 0 }}>
                      −1
                    </Button>
                    <Button variant="contained" color="error" fullWidth onClick={() => livePoint(side, 1)} aria-label={`One point for ${name}`} data-testid={`live-${side}-plus`} sx={{ fontWeight: 900, fontSize: '1.15rem', py: 1.25 }}>
                      +1
                    </Button>
                  </Stack>
                </Box>
              </Grid>
            );
          })}

          <Grid item xs={6}>
            <Button
              fullWidth
              variant="outlined"
              onClick={endSet}
              data-testid="end-set"
              disabled={
                !hasLivePoints(scoreForm.liveScore) ||
                scoreForm.liveScore.player1CurrentScore === scoreForm.liveScore.player2CurrentScore ||
                (scoreForm.liveScore.currentSet || 1) >= MAX_SETS
              }
            >
              Set over · start Set {(scoreForm.liveScore.currentSet || scoreForm.sets.length + 1) + 1}
            </Button>
          </Grid>
          <Grid item xs={6}>
            <Button fullWidth variant="contained" color="success" onClick={endMatch} data-testid="end-match">
              End match
            </Button>
          </Grid>
          <Grid item xs={12}>
            <Typography variant="caption" color="text.secondary">
              “Set over” files these points as Set {scoreForm.liveScore.currentSet || scoreForm.sets.length + 1} below and starts the next set at 0–0. “End match” files them as the last set and marks the winner. Ended a set by mistake? Delete it below and its points come back.
            </Typography>
          </Grid>

          {/* Current Set */}
          <Grid item xs={6}>
            <TextField
              fullWidth
              size="small"
              label="Current Set #"
              type="number"
              value={
                scoreForm.liveScore.currentSet === 0
                  ? ''
                  : scoreForm.liveScore.currentSet
              }
              onChange={(e) =>
                setScoreForm(f => ({
                  ...f,
                  liveScore: {
                    ...f.liveScore,
                    currentSet:
                      e.target.value === ''
                        ? 0
                        : parseInt(e.target.value) || 1,
                  },
                }))
              }
            />
          </Grid>

          {/* Serving */}
          <Grid item xs={6}>
            <FormControl fullWidth size="small">
              <InputLabel>Serving</InputLabel>

              <Select
                value={scoreForm.liveScore.server}
                label="Serving"
                onChange={(e) =>
                  setScoreForm(f => ({
                    ...f,
                    liveScore: {
                      ...f.liveScore,
                      server: e.target.value as any,
                    },
                  }))
                }
              >
                <MenuItem value="player1">
                  {scoreForm.player1Name || 'Player 1'} 🏸
                </MenuItem>

                <MenuItem value="player2">
                  {scoreForm.player2Name || 'Player 2'} 🏸
                </MenuItem>
              </Select>
            </FormControl>
          </Grid>
        </>
      )}

      {/* =========================
          SET-BY-SET SCORES
      ========================== */}
      {!singleScore && (scoreForm.status === 'live' ||
        scoreForm.status === 'completed') && (
        <>
          <Grid item xs={12}>
            <Stack
              direction="row"
              justifyContent="space-between"
              alignItems="center"
            >
              <Typography
                variant="subtitle2"
                fontWeight={700}
              >
                Set Scores
              </Typography>

              <Button size="small" onClick={addSet} data-testid="add-set">
                + Add Set
              </Button>
            </Stack>
          </Grid>

          {scoreForm.sets.map((s, idx) => (
            <React.Fragment key={idx}>
              {/* Set number */}
              <Grid item xs={1}>
                <Typography
                  variant="caption"
                  sx={{
                    mt: 1.5,
                    display: 'block',
                  }}
                >
                  S{s.set}
                </Typography>
              </Grid>

              {/* Player 1 score */}
              <Grid item xs={5}>
                <TextField
                  size="small"
                  fullWidth
                  label={scoreForm.player1Name || 'P1'}
                  type="number"
                  value={
                    s.player1Score === 0
                      ? ''
                      : s.player1Score
                  }
                  onChange={(e) => {
                    const v =
                      e.target.value === ''
                        ? 0
                        : parseInt(e.target.value) || 0;

                    const sets = [...scoreForm.sets];

                    sets[idx] = {
                      ...sets[idx],
                      player1Score: v,
                    };

                    setForm(withSets(formRef.current, sets));
                  }}
                />
              </Grid>

              {/* Player 2 score */}
              <Grid item xs={5}>
                <TextField
                  size="small"
                  fullWidth
                  label={scoreForm.player2Name || 'P2'}
                  type="number"
                  value={
                    s.player2Score === 0
                      ? ''
                      : s.player2Score
                  }
                  onChange={(e) => {
                    const v =
                      e.target.value === ''
                        ? 0
                        : parseInt(e.target.value) || 0;

                    const sets = [...scoreForm.sets];

                    sets[idx] = {
                      ...sets[idx],
                      player2Score: v,
                    };

                    setForm(withSets(formRef.current, sets));
                  }}
                />
              </Grid>

              {/* Delete Set */}
              <Grid item xs={1}>
                <IconButton
                  size="small"
                  color="error"
                  aria-label={`Delete set ${s.set}`}
                  onClick={() => removeSet(idx)}
                >
                  <Delete fontSize="small" />
                </IconButton>
              </Grid>
            </React.Fragment>
          ))}

          {/* Set summary */}
          <Grid item xs={12}>
            <Typography
              variant="caption"
              color="text.secondary"
            >
              Sets: {scoreForm.player1Name || 'P1'}{' '}
              <strong>{scoreForm.player1Sets}</strong>
              {' — '}
              <strong>{scoreForm.player2Sets}</strong>{' '}
              {scoreForm.player2Name || 'P2'}
            </Typography>
          </Grid>
        </>
      )}

      {/* =========================
          WINNER + DURATION
      ========================== */}
      {scoreForm.status === 'completed' && (
        <>
          {/* Winner */}
          <Grid item xs={12}>
            <FormControl fullWidth size="small">
              <InputLabel>Winner</InputLabel>

              <Select
                value={scoreForm.winnerName}
                label="Winner"
                onChange={(e) =>
                  setScoreForm({
                    ...scoreForm,
                    winnerName: e.target.value,
                  })
                }
              >
                <MenuItem value="">
                  {singleScore && editingMatch?.stage === 'league' ? drawWord : '— Select Winner —'}
                </MenuItem>

                <MenuItem
                  value={scoreForm.player1Name || ''}
                >
                  {scoreForm.player1Name || 'Player 1'}
                  {scoreForm.player1Partner
                    ? ` / ${scoreForm.player1Partner}`
                    : ''}
                </MenuItem>

                <MenuItem
                  value={scoreForm.player2Name || ''}
                >
                  {scoreForm.player2Name || 'Player 2'}
                  {scoreForm.player2Partner
                    ? ` / ${scoreForm.player2Partner}`
                    : ''}
                </MenuItem>
              </Select>
            </FormControl>
          </Grid>

          {/* Duration */}
          <Grid item xs={12}>
            <TextField
              fullWidth
              size="small"
              label="Duration (minutes)"
              type="number"
              value={scoreForm.duration}
              onChange={(e) =>
                setScoreForm({
                  ...scoreForm,
                  duration:
                    parseInt(e.target.value) || 0,
                })
              }
            />
          </Grid>
        </>
      )}

    </Grid>
  </DialogContent>

  <DialogActions>
    <Button onClick={() => setScoreDialog(false)}>
      {scoreForm.status === 'live' ? 'Close' : 'Cancel'}
    </Button>

    <Button
      variant="contained"
      onClick={() => handleUpdateMatchScore()}
      data-testid="score-save"
    >
      Save
    </Button>
  </DialogActions>
</Dialog>
    </Container>
  );
}