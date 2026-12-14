import type { Routes } from '@angular/router';
import { authGuard, guestGuard, roleGuard } from './core/guards';
import { Shell } from './layout/shell';

export const routes: Routes = [
  { path: 'login', canActivate: [guestGuard], loadComponent: () => import('./pages/auth/login').then((m) => m.LoginPage), title: 'Sign in · FlowDesk' },
  { path: 'register', canActivate: [guestGuard], loadComponent: () => import('./pages/auth/register').then((m) => m.RegisterPage), title: 'Create account · FlowDesk' },
  {
    path: '',
    component: Shell,
    canActivate: [authGuard],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
      { path: 'dashboard', loadComponent: () => import('./pages/dashboard/dashboard').then((m) => m.DashboardPage), title: 'Dashboard · FlowDesk' },
      { path: 'tickets', loadComponent: () => import('./pages/tickets/ticket-list').then((m) => m.TicketListPage), title: 'Tickets · FlowDesk' },
      { path: 'tickets/new', loadComponent: () => import('./pages/tickets/ticket-new').then((m) => m.TicketNewPage), title: 'New ticket · FlowDesk' },
      { path: 'tickets/:id', loadComponent: () => import('./pages/tickets/ticket-detail').then((m) => m.TicketDetailPage), title: 'Ticket · FlowDesk' },
      {
        path: 'insights',
        canActivate: [roleGuard('admin', 'manager')],
        loadComponent: () => import('./pages/insights/insights').then((m) => m.InsightsPage),
        title: 'Insights · FlowDesk',
      },
      {
        path: 'admin/users',
        canActivate: [roleGuard('admin')],
        loadComponent: () => import('./pages/admin/users').then((m) => m.UsersPage),
        title: 'Users · FlowDesk',
      },
    ],
  },
  { path: '**', redirectTo: 'dashboard' },
];
