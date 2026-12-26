'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  Radio,
  RadioGroup,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { ClubRounds, FixtureGroup, SEX_KEYS, SexKey, categoryOf, groupNameFor, normalizeGroups, normalizeSeparate, pairAges, partialDraw, readClubs, sexKeyOf, sexWord } from '../../lib/draw';
import { FORMAT_LABELS, TournamentFormat } from '../../lib/league';
import { COMPETITION_LABELS, competitionOf, defaultClubRounds, divisionOptions, sportRules } from '../../lib/tournamentSports';

// The owner's "Generate Fixtures" step (/admin/tournaments → Matches). Three choices are made here
// and nowhere else: which registered categories play one set of fixtures together (Under 10 and
// Under 11 as "Under 11"), whether a set of fixtures is drawn for boys and girls together or
// separately, and how the draw treats players of the same club. Untouched, it draws every
// category by itself with boys and girls together — as fixtures always were.
//
// A tournament that already has matches gets one more choice, "Which fixtures to replace": all of
// them (as it always was) or only the sets the owner ticks, so one group can be put together or
// drawn again while the others keep their matches and scores (`partialDraw` in lib/draw.ts says
// what else has to go with the ticked sets; the server works it out again by itself).

interface Props {
  tournament: { _id: string; name: string; sport: string; format?: TournamentFormat; competition?: string; fixtureGroups?: FixtureGroup[]; fixtureSeparate?: string[] };
  /** Matches this tournament already has, and how many of them are live or finished — in all, and
   *  for each set of fixtures (group) that has matches */
  existing: { total: number; started: number; sets?: { name: string; total: number; started: number }[] };
  onClose: () => void;
  /** Fixtures were generated: reload the matches and the tournament */
  onDone: () => void;
}

interface Entry {
  category: string;
  clubName: string;
  sex: SexKey; // boys / girls, or others when the registration says "Other" or nothing
}

interface ResultGroup {
  group: string;
  category: string;
  contents: string;
  teams: number;
  matches: number;
  clubs: number;
  sameClub: { round1: number; round2: number };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export default function GenerateFixturesDialog({ tournament, existing, onClose, onDone }: Props) {
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down('sm'));
  const rules = sportRules(tournament.sport);
  const format: TournamentFormat = rules.formats.includes(tournament.format || 'knockout') ? tournament.format || 'knockout' : 'knockout';
  const league = format !== 'knockout';
  const entryWord = rules.team ? 'team' : 'entry';
  const entries = (n: number) => plural(n, entryWord, rules.team ? 'teams' : 'entries');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [rows, setRows] = useState<Entry[]>([]);
  // registered category → the fixtures it plays in (its own name = by itself)
  const [plays, setPlays] = useState<Record<string, string>>({});
  // the fixtures (by name) drawn for boys and girls separately; the rest are mixed
  const [separate, setSeparate] = useState<string[]>([]);
  const [clubRounds, setClubRounds] = useState<ClubRounds>(defaultClubRounds(tournament));
  // which fixtures the draw replaces: all of them, or only the sets ticked
  const [scope, setScope] = useState<'all' | 'some'>('all');
  const [ticked, setTicked] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ message: string; groups: ResultGroup[]; clubRounds: ClubRounds } | null>(null);

  useEffect(() => {
    let gone = false;
    (async () => {
      try {
        const res = await fetch(`/api/admin/tournament-registrations?tournamentId=${tournament._id}&source=all&paymentChoice=all&paymentStatus=all`);
        const data = await res.json();
        if (!data.success) throw new Error(data.error || 'Could not load the registrations');
        if (gone) return;
        const list: Entry[] = (data.registrations || []).map((r: any) => ({ category: categoryOf(r.category === '-' ? '' : r.category), clubName: r.clubName || '', sex: sexKeyOf(r.sex) }));
        setRows(list);
        // start from what this tournament used last time; a category registered since then plays by itself
        const saved = normalizeGroups(tournament.fixtureGroups);
        setPlays(Object.fromEntries(Array.from(new Set(list.map((r) => r.category))).map((c) => [c, groupNameFor(c, saved)])));
        setSeparate(normalizeSeparate(tournament.fixtureSeparate));
      } catch (e: any) {
        if (!gone) setError(e.message || 'Could not load the registrations');
      } finally {
        if (!gone) setLoading(false);
      }
    })();
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tournament._id]);

  const categories = useMemo(() => {
    const count = new Map<string, number>();
    rows.forEach((r) => count.set(r.category, (count.get(r.category) || 0) + 1));
    // "Under 6" before "Under 10": by the number in the name, then by name
    const age = (c: string) => Number(/(\d+)\s*\+?\)?$/.exec(c)?.[1] ?? 999);
    return [...count.entries()].map(([name, n]) => ({ name, count: n })).sort((a, b) => a.name.replace(/\d+.*$/, '').localeCompare(b.name.replace(/\d+.*$/, '')) || age(a.name) - age(b.name) || a.name.localeCompare(b.name));
  }, [rows]);
  const target = (c: string) => (plays[c] || '').replace(/\s+/g, ' ').trim() || c;

  // The sets of fixtures the categories make: each name with the categories, entries and the
  // boys and girls in it
  const bases = useMemo(() => {
    const names = Array.from(new Set(categories.map((c) => target(c.name))));
    return names.map((name) => {
      const parts = categories.filter((c) => target(c.name) === name);
      const members = rows.filter((r) => target(r.category) === name);
      const sexes = Object.fromEntries(SEX_KEYS.map((k) => [k, members.filter((r) => r.sex === k).length])) as Record<SexKey, number>;
      return { name, parts, count: members.length, sexes };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categories, plays, rows]);
  const groups: FixtureGroup[] = useMemo(() => normalizeGroups(bases.map((f) => ({ name: f.name, categories: f.parts.map((p) => p.name) }))), [bases]);
  // Teams register without boys/girls, so a team sport is always drawn as one
  const canSeparate = !rules.team;
  const isSeparate = (name: string) => canSeparate && separate.includes(name);
  const separated = bases.filter((b) => isSeparate(b.name)).map((b) => b.name);
  // What will be drawn: a mixed set as it is, a separated one as boys, girls (and others)
  const fixtures = useMemo(() => {
    const partsOf = (name: string, sex?: SexKey) =>
      categories
        .filter((c) => target(c.name) === name)
        .map((c) => ({ name: c.name, count: rows.filter((r) => r.category === c.name && (!sex || r.sex === sex)).length }))
        .filter((p) => p.count > 0);
    return bases.flatMap((b) =>
      isSeparate(b.name)
        ? SEX_KEYS.filter((k) => b.sexes[k] > 0).map((k) => ({ name: `${b.name} · ${sexWord(k, b.name)}`, base: b.name, parts: partsOf(b.name, k), count: b.sexes[k] }))
        : [{ name: b.name, base: b.name, parts: partsOf(b.name), count: b.count }]
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bases, separate, rows, categories, canSeparate]);
  const drawable = fixtures.filter((f) => f.count >= 2);
  // "Only the sets I tick": what is drawn, which existing fixtures go for it and which stay
  const existingSets = existing.sets || [];
  const some = scope === 'some' && existing.total > 0;
  const part = useMemo(
    () =>
      partialDraw({
        categories: categories.map((c) => c.name),
        existing: existingSets.map((e) => e.name),
        planned: fixtures.map((f) => f.name),
        oldPlan: { groups: normalizeGroups(tournament.fixtureGroups), separate: normalizeSeparate(tournament.fixtureSeparate) },
        newPlan: { groups, separate: separated },
        only: ticked,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [categories, fixtures, groups, separate, ticked, existing.sets]
  );
  const setInfo = (name: string) => existingSets.find((e) => e.name === name);
  const removed = existingSets.filter((e) => part.remove.includes(e.name));
  const stays = existingSets.filter((e) => !part.remove.includes(e.name));
  const removedTotal = removed.reduce((n, e) => n + e.total, 0);
  const removedStarted = removed.reduce((n, e) => n + e.started, 0);
  const willDraw = some ? drawable.filter((f) => part.draw.includes(f.name)) : drawable;
  const sexCount = (b: { name: string; sexes: Record<SexKey, number> }) =>
    SEX_KEYS.filter((k) => b.sexes[k] > 0)
      .map((k) => `${b.sexes[k]} ${k === 'others' ? 'not stated' : sexWord(k, b.name).toLowerCase()}`)
      .join(' · ');
  const unstated = bases.filter((b) => isSeparate(b.name)).reduce((n, b) => n + b.sexes.others, 0);
  const paired = useMemo(() => pairAges(categories.map((c) => c.name)), [categories]);
  const options = useMemo(() => Array.from(new Set([...categories.map((c) => c.name), ...divisionOptions(tournament.sport)])), [categories, tournament.sport]);

  const clubs = useMemo(() => readClubs(rows.map((r) => r.clubName)), [rows]);
  const first = league ? 'matchday 1' : 'the first round';
  const second = league ? 'matchday 2' : 'the second round';
  const usual = defaultClubRounds(tournament);

  const generate = async () => {
    setSaving(true);
    setError('');
    try {
      const res = await fetch(`/api/tournaments/${tournament._id}/generate-fixtures`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force: true, groups, separate: separated, clubRounds, ...(some && { only: ticked }) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!data.success) throw new Error(data.error || 'Could not generate the fixtures');
      setResult({ message: data.message, groups: data.groups || [], clubRounds: data.clubRounds });
      onDone();
    } catch (e: any) {
      setError(e.message || 'Could not generate the fixtures');
    } finally {
      setSaving(false);
    }
  };

  const clubLine = (g: ResultGroup, rounds: ClubRounds) => {
    if (!g.matches) return `needs at least 2 ${rules.team ? 'teams' : 'entries'} — no matches`;
    if (!g.clubs) return 'no club names given';
    if (rounds === 0) return `${plural(g.clubs, 'club')} · order of registration`;
    const left = [
      g.sameClub.round1 ? `${plural(g.sameClub.round1, 'same-club match', 'same-club matches')} in ${first}` : '',
      rounds === 2 && g.sameClub.round2 ? `${plural(g.sameClub.round2, 'possible same-club meeting')} in ${second}` : '',
    ].filter(Boolean);
    return `${plural(g.clubs, 'club')} · ${left.length ? `${left.join(', ')} could not be avoided` : `no same-club match in ${rounds === 2 ? `${first} or ${second}` : first}`}`;
  };

  return (
    <Dialog open onClose={saving ? undefined : onClose} fullWidth maxWidth="sm" fullScreen={fullScreen} data-testid="generate-dialog">
      <DialogTitle sx={{ pb: 0.5 }}>
        Generate fixtures
        <Typography variant="body2" color="text.secondary">
          {tournament.name} · {FORMAT_LABELS[format]} · {COMPETITION_LABELS[competitionOf(tournament)]}
        </Typography>
      </DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 1.5 }} data-testid="generate-error">{error}</Alert>}
        {loading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 5 }}><CircularProgress /></Box>
        ) : result ? (
          <Box data-testid="generate-result">
            <Alert severity="success" sx={{ mb: 1.5 }}>{result.message}</Alert>
            <Stack divider={<Divider flexItem />} spacing={1}>
              {result.groups.map((g) => (
                <Box key={g.category} data-testid="generate-result-group">
                  <Typography variant="body2" fontWeight={700}>
                    Group {g.group} — {g.category}
                    {g.contents && <Typography component="span" variant="body2" color="text.secondary"> ({g.contents})</Typography>}
                  </Typography>
                  <Typography variant="caption" color="text.secondary" component="div">
                    {entries(g.teams)}{g.matches ? ` · ${plural(g.matches, 'match', 'matches')}` : ''} · {clubLine(g, result.clubRounds)}
                  </Typography>
                </Box>
              ))}
            </Stack>
          </Box>
        ) : rows.length < 2 ? (
          <Alert severity="info">At least 2 registered {rules.team ? 'teams' : 'players'} are needed before fixtures can be drawn.</Alert>
        ) : (
          <>
            <Typography variant="subtitle2" sx={{ mt: 0.5 }}>1. Which categories play together</Typography>
            <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 1 }}>
              Each registered category gets its own fixtures unless you put it with another: choose the same name under &quot;Plays in&quot; for the categories that should play together (Under 10 and Under 11 → Under 11). The registrations themselves are not changed.
            </Typography>
            <Stack direction="row" sx={{ flexWrap: 'wrap', gap: 0.75, mb: 1.25 }}>
              <Chip
                label="Each category by itself"
                size="small"
                color={groups.length === 0 ? 'primary' : 'default'}
                variant={groups.length === 0 ? 'filled' : 'outlined'}
                onClick={() => setPlays(Object.fromEntries(categories.map((c) => [c.name, c.name])))}
                data-testid="preset-separate"
              />
              {paired.length > 0 && (
                <Chip
                  label="Two ages together (6-7, 8-9, 10-11 …)"
                  size="small"
                  color={JSON.stringify(groups) === JSON.stringify(paired) ? 'primary' : 'default'}
                  variant={JSON.stringify(groups) === JSON.stringify(paired) ? 'filled' : 'outlined'}
                  onClick={() => setPlays(Object.fromEntries(categories.map((c) => [c.name, groupNameFor(c.name, paired)])))}
                  data-testid="preset-pairs"
                />
              )}
            </Stack>
            <Stack spacing={1.25}>
              {categories.map((c) => (
                <Stack key={c.name} direction="row" spacing={1} alignItems="center" data-testid="category-row">
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="body2" fontWeight={600} noWrap>{c.name}</Typography>
                    <Typography variant="caption" color="text.secondary">{entries(c.count)}</Typography>
                  </Box>
                  <Autocomplete
                    freeSolo
                    disableClearable
                    size="small"
                    options={options}
                    value={plays[c.name] ?? c.name}
                    inputValue={plays[c.name] ?? c.name}
                    onInputChange={(_, v) => setPlays((p) => ({ ...p, [c.name]: v }))}
                    sx={{ width: { xs: 170, sm: 240 }, flexShrink: 0 }}
                    renderInput={(params) => <TextField {...params} label="Plays in" inputProps={{ ...params.inputProps, 'aria-label': `${c.name} plays in`, maxLength: 60 }} />}
                  />
                </Stack>
              ))}
            </Stack>
            {canSeparate && (
              <>
                <Typography variant="subtitle2" sx={{ mt: 2.5 }}>2. Boys and girls</Typography>
                <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 1 }}>
                  Each set of fixtures is drawn with boys and girls together unless you choose &quot;Separately&quot; for it: then the boys and the girls each get their own fixtures. Choose set by set — a small age group can stay together while a big one is separated.
                </Typography>
                <Stack direction="row" sx={{ flexWrap: 'wrap', gap: 0.75, mb: 1.25 }}>
                  <Chip
                    label="All together"
                    size="small"
                    color={separated.length === 0 ? 'primary' : 'default'}
                    variant={separated.length === 0 ? 'filled' : 'outlined'}
                    onClick={() => setSeparate([])}
                    data-testid="sex-all-together"
                  />
                  <Chip
                    label="All separately"
                    size="small"
                    color={separated.length === bases.length ? 'primary' : 'default'}
                    variant={separated.length === bases.length ? 'filled' : 'outlined'}
                    onClick={() => setSeparate(bases.map((b) => b.name))}
                    data-testid="sex-all-separate"
                  />
                </Stack>
                <Stack spacing={1.25}>
                  {bases.map((b) => (
                    <Stack key={b.name} direction="row" spacing={1} alignItems="center" data-testid="sex-row">
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography variant="body2" fontWeight={600} noWrap>{b.name}</Typography>
                        <Typography variant="caption" color="text.secondary">{sexCount(b)}</Typography>
                      </Box>
                      <ToggleButtonGroup
                        exclusive
                        size="small"
                        color="primary"
                        value={isSeparate(b.name) ? 'separate' : 'together'}
                        onChange={(_, v) => {
                          if (!v) return;
                          setSeparate((list) => (v === 'separate' ? Array.from(new Set([...list, b.name])) : list.filter((n) => n !== b.name)));
                        }}
                        aria-label={`Boys and girls in ${b.name}`}
                        sx={{ flexShrink: 0 }}
                      >
                        <ToggleButton value="together" sx={{ px: 1.25, py: 0.5, textTransform: 'none' }}>Together</ToggleButton>
                        <ToggleButton value="separate" sx={{ px: 1.25, py: 0.5, textTransform: 'none' }}>Separately</ToggleButton>
                      </ToggleButtonGroup>
                    </Stack>
                  ))}
                </Stack>
                {unstated > 0 && (
                  <Alert severity="warning" sx={{ mt: 1.25 }} data-testid="sex-unstated">
                    {plural(unstated, 'entry has', 'entries have')} neither boy nor girl recorded and would play as &quot;Others&quot;. Set it under Registrations → edit → Sex, then come back.
                  </Alert>
                )}
              </>
            )}

            <Box sx={{ mt: 1.5, p: 1.25, bgcolor: 'action.hover', borderRadius: 1 }} data-testid="fixtures-preview">
              <Typography variant="caption" fontWeight={700} component="div" sx={{ mb: 0.5 }}>
                {some ? `${plural(drawable.length, 'set')} of fixtures with these choices (tick below which to draw)` : `${plural(drawable.length, 'set')} of fixtures will be drawn`}
              </Typography>
              {fixtures.map((f) => (
                <Typography key={f.name} variant="caption" component="div" color={f.count >= 2 ? 'text.primary' : 'warning.dark'} data-testid="fixtures-preview-row">
                  <strong>{f.name}</strong> — {entries(f.count)}
                  {(f.parts.length > 1 || f.parts[0]?.name !== f.base) && ` (${f.parts.map((p) => `${p.name}: ${p.count}`).join(' + ')})`}
                  {f.count < 2 && ` · needs at least 2 — no matches`}
                </Typography>
              ))}
            </Box>

            <Typography variant="subtitle2" sx={{ mt: 2.5 }}>{canSeparate ? 3 : 2}. Players of the same club</Typography>
            <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 0.5 }}>
              {league
                ? 'In a league everyone meets everyone; this decides who meets on the first matchdays.'
                : 'The draw can mix the players so that two of the same club do not meet early, as far as the numbers allow.'}
            </Typography>
            <RadioGroup value={String(clubRounds)} onChange={(e) => setClubRounds(Number(e.target.value) as ClubRounds)}>
              {([
                [2, `Mix the draw, same club apart in ${first} and ${second}`],
                [1, `Mix the draw, same club apart in ${first}`],
                [0, 'As before: in the order of registration, clubs not looked at'],
              ] as [ClubRounds, string][]).map(([value, label]) => (
                <FormControlLabel
                  key={value}
                  value={String(value)}
                  control={<Radio size="small" inputProps={{ 'aria-label': label }} />}
                  label={
                    <Typography variant="body2">
                      {label}
                      {value === usual && <Typography component="span" variant="caption" color="text.secondary"> — usual for {COMPETITION_LABELS[competitionOf(tournament)]}</Typography>}
                    </Typography>
                  }
                  sx={{ alignItems: 'flex-start', '& .MuiRadio-root': { pt: 0.5 }, mb: 0.25 }}
                />
              ))}
            </RadioGroup>
            <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.5 }} data-testid="clubs-read">
              {clubs.clubs.length === 0
                ? 'Nobody gave a club name, so there is nothing to keep apart: a mixed draw is simply random.'
                : <>Clubs as read from the registrations: {clubs.clubs.map((c) => `${c.name} ${c.count}${c.alsoWritten.length ? ` (also written ${c.alsoWritten.map((w) => `“${w}”`).join(', ')})` : ''}`).join(' · ')}{clubs.without ? ` · no club ${clubs.without}` : ''}. A wrong club name is corrected under Registrations → edit.</>}
            </Typography>

            {existing.total > 0 && (
              <>
                <Typography variant="subtitle2" sx={{ mt: 2.5 }}>{canSeparate ? 4 : 3}. Which fixtures to replace</Typography>
                <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 0.5 }}>
                  This tournament already has {plural(existing.total, 'match', 'matches')}. Draw everything again, or only the sets you tick — the others then keep their matches and scores.
                </Typography>
                <RadioGroup value={scope} onChange={(e) => setScope(e.target.value as 'all' | 'some')}>
                  <FormControlLabel
                    value="all"
                    control={<Radio size="small" inputProps={{ 'aria-label': 'Replace all fixtures' }} />}
                    label={<Typography variant="body2">All of them — every match is replaced by the new draw</Typography>}
                    sx={{ mb: 0.25 }}
                  />
                  <FormControlLabel
                    value="some"
                    control={<Radio size="small" inputProps={{ 'aria-label': 'Only the sets I tick' }} />}
                    label={<Typography variant="body2">Only the sets I tick — the other sets stay exactly as they are</Typography>}
                    sx={{ mb: 0.25 }}
                  />
                </RadioGroup>
                {some && (
                  <Stack sx={{ pl: 1 }} data-testid="scope-sets">
                    {fixtures.map((f) => {
                      const has = setInfo(f.name);
                      const pulled = part.draw.includes(f.name) && !ticked.includes(f.name);
                      return (
                        <FormControlLabel
                          key={f.name}
                          data-testid="scope-row"
                          disabled={f.count < 2}
                          control={
                            <Checkbox
                              size="small"
                              checked={part.draw.includes(f.name)}
                              indeterminate={pulled}
                              onChange={(e) => setTicked((list) => (e.target.checked ? Array.from(new Set([...list, f.name])) : list.filter((n) => n !== f.name)))}
                              inputProps={{ 'aria-label': `Draw ${f.name}` }}
                            />
                          }
                          label={
                            <Typography variant="body2">
                              <strong>{f.name}</strong>
                              <Typography component="span" variant="caption" color="text.secondary">
                                {' '}— {entries(f.count)} · {has ? `has ${plural(has.total, 'match', 'matches')}${has.started ? `, ${has.started} live or finished` : ''}` : 'no fixtures yet'}
                                {f.count < 2 && ' · needs at least 2'}
                                {pulled && ' · drawn too: its players are in fixtures that are replaced'}
                              </Typography>
                            </Typography>
                          }
                          sx={{ alignItems: 'flex-start', '& .MuiCheckbox-root': { pt: 0.25, pb: 0.25 }, mb: 0.25 }}
                        />
                      );
                    })}
                  </Stack>
                )}
                {!some ? (
                  <Alert severity={existing.started ? 'error' : 'warning'} sx={{ mt: 1.5 }} data-testid="generate-replace">
                    The {plural(existing.total, 'match', 'matches')} this tournament already has will be replaced by the new draw.
                    {existing.started > 0 && ` ${plural(existing.started, 'of them is', 'of them are')} live or finished — their scores will be lost.`}
                  </Alert>
                ) : part.draw.length === 0 ? (
                  <Alert severity="info" sx={{ mt: 1.5 }} data-testid="generate-replace">Tick the sets of fixtures to draw. Nothing else is touched.</Alert>
                ) : (
                  <Alert severity={removedStarted ? 'error' : removedTotal ? 'warning' : 'info'} sx={{ mt: 1.5 }} data-testid="generate-replace">
                    New fixtures for <strong>{part.draw.join(', ')}</strong>.
                    {removed.length > 0 && (
                      <> Deleted for it: {removed.map((e) => `${e.name} (${plural(e.total, 'match', 'matches')})`).join(', ')}
                        {removedStarted > 0 ? ` — ${plural(removedStarted, 'of them is', 'of them are')} live or finished, their scores will be lost.` : '.'}
                      </>
                    )}
                    {stays.length > 0 && <> Staying as they are: {stays.map((e) => e.name).join(', ')}.</>}
                  </Alert>
                )}
              </>
            )}
          </>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        {result ? (
          <Button variant="contained" onClick={onClose}>Done</Button>
        ) : (
          <>
            <Button onClick={onClose} disabled={saving}>Cancel</Button>
            <Button variant="contained" color="secondary" onClick={generate} disabled={saving || loading || willDraw.length === 0} data-testid="generate-go">
              {saving ? 'Drawing…' : some ? `Draw ${plural(willDraw.length, 'set')}` : existing.total > 0 ? 'Replace with a new draw' : 'Generate fixtures'}
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}
