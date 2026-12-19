import type { AuthContext } from '../auth/guards.js';
import { personalDay } from './tv-personal.js';
import { buildDashboard } from './dashboard.js';
import { listProfiles } from './profiles.js';
import { themeById } from '../../shared/themes.js';
import { groupTvChores } from '../../shared/tv-profiles.js';
import { isModuleAvailable, type ModuleId } from '../../shared/modules.js';

/** Native presentation of existing permission-filtered data, not a second household model. */
export function nativeTvDisplay(ctx: AuthContext) {
  const appearance = ctx.household.settings.displayAppearance;
  const theme = appearance?.theme;
  const colors = theme?.id === 'custom' ? theme.custom : themeById(theme?.id ?? 'slate').tokens;
  const section = (title: string, items: {title:string;detail:string}[]) => ({title, items});
  // Native TV presentation follows the same household activation and viewer
  // visibility as navigation and Kiosk Studio. Turning a module back on restores
  // its section without losing data.
  const moduleTarget = { profileId: ctx.tvViewerMode ? ctx.tvViewerId ?? ctx.profile.id : null, displayId: null };
  const available = (id: ModuleId) => isModuleAvailable(ctx.household.settings, id, moduleTarget);
  const rewardsOn = available('rewards');
  let sections: ReturnType<typeof section>[];
  let today: string;
  if (ctx.tvViewerMode) {
    const day = personalDay(ctx); today = day.today;
    const groups = groupTvChores(day.chores, today);
    const chores = (items: typeof day.chores) => items.map(c => ({title:c.choreTitle ?? "Chore",detail:`${c.status}${rewardsOn?` · ${c.points} points`:''}${c.description ? ' · '+c.description : ''}`}));
    sections = [];
    if (available('chores')) {
      sections.push(section('Today’s chores',chores(groups.dueToday)),section('Overdue',chores(groups.overdue)),section('Upcoming chores',chores(groups.upcoming)));
    }
    if (available('calendar')) {
      sections.push(section('Important dates',day.events.map(e=>({title:e.title,detail:`${e.occurrenceDate}${e.allDay?' · All day':''}${e.location?' · '+e.location:''}`}))));
    }
    if(day.rewardsEnabled && day.member && rewardsOn) sections.push(section('Points and rewards',[
      {title:`${day.member.available} points available`,detail:`${day.member.earned} earned · ${day.member.spent} redeemed`},
      ...(day.member.goal ? [{title:day.member.goal.title,detail:`Goal · ${day.member.goal.cost} points`}] : []),
      ...day.rewards.map(r=>({title:r.title,detail:`${r.cost} points${r.description?' · '+r.description:''}`})),
    ]));
  } else {
    const data = buildDashboard(ctx,listProfiles(),{fullLists:true}); today = data.today;
    sections = [];
    if (available('calendar')) {
      sections.push(section('Calendar', [...data.appointments,...data.upcoming].map(e=>({title:e.title,detail:`${e.occurrenceDate}${e.allDay?' · All day':''}${e.location?' · '+e.location:''}`}))));
    }
    if (available('chores')) {
      sections.push(section('Household chores',data.choresByProfile.flatMap(group=>group.items.map(c=>({title:c.choreTitle ?? "Chore",detail:`${group.name} · ${c.status}${rewardsOn?` · ${c.points} points`:''}`})))));
    }
    if (available('groceries')) {
      sections.push(section('Shopping list',data.grocery.items.filter(item=>!item.done).map(item=>({title:item.name,detail:[item.quantity,item.unit].filter(Boolean).join(' ')}))));
    }
  }
  return {title:ctx.tvViewerMode?ctx.profile.displayName:ctx.household.name,today,personal:ctx.tvViewerMode,
    palette:{background:colors.bg,panel:colors.panel,text:colors.text,accent:colors.accent},
    background:appearance?.background ?? null,
    sections:sections.map(s=>({...s,items:s.items.slice(0,100)}))};
}
