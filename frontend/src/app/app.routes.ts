import type { Routes } from '@angular/router';
import { authGuard, authReady, landingGuard } from './core/auth/auth-guards';
import { setupCheck, setupGuard, welcomeGuard } from './core/setup/setup';

export const routes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    canActivate: [landingGuard],
    loadComponent: () => import('./features/landing/landing').then((m) => m.Landing),
  },
  { path: 'faq', canActivate: [authReady, setupCheck], loadComponent: () => import('./features/faq/faq').then((m) => m.FaqPage) },
  { path: 'signin', loadComponent: () => import('./features/signin/signin').then((m) => m.Signin) },
  { path: 'callback', loadComponent: () => import('./features/signin/callback').then((m) => m.Callback) },
  {
    path: '',
    canActivateChild: [authGuard],
    children: [
      { path: 'welcome', canActivate: [welcomeGuard], loadComponent: () => import('./features/welcome/welcome').then((m) => m.Welcome) },
      // Open during the setup too, as it has the way to sign out.
      { path: 'more', canActivate: [setupCheck], loadComponent: () => import('./features/more/more').then((m) => m.MorePage) },
      // Not held up by the setup: joining a crew can bring places with it, which makes the setup shorter.
      { path: 'join/:invite', canActivate: [setupCheck], loadComponent: () => import('./features/crew/join').then((m) => m.JoinPage) },
    ],
  },
  {
    path: '',
    canActivateChild: [authGuard, setupGuard],
    children: [
      { path: 'best', loadComponent: () => import('./features/best/best').then((m) => m.Best) },
      { path: 'check', loadComponent: () => import('./features/check/check').then((m) => m.Check) },
      { path: 'log', loadComponent: () => import('./features/log/log').then((m) => m.Log) },
      { path: 'log/:ratingId', loadComponent: () => import('./features/log/rating-page').then((m) => m.RatingPage) },
      { path: 'settings', loadComponent: () => import('./features/settings/settings').then((m) => m.SettingsPage) },
      { path: 'crew', loadComponent: () => import('./features/crew/crew').then((m) => m.CrewPage) },
      { path: 'settings/assistants', loadComponent: () => import('./features/assistants/assistants').then((m) => m.AssistantsPage) },
      { path: 'places', loadComponent: () => import('./features/places/places').then((m) => m.Places) },
      { path: 'places/new', loadComponent: () => import('./features/places/new-location').then((m) => m.NewLocation) },
      { path: 'places/:locationId', loadComponent: () => import('./features/places/location-page').then((m) => m.LocationPage) },
      { path: 'places/:locationId/spots/:spotId', loadComponent: () => import('./features/places/spot-page').then((m) => m.SpotPage) },
    ],
  },
  // Where these pages were before there was one Settings page.
  { path: 'profile', redirectTo: 'settings' },
  { path: 'assistants', redirectTo: 'settings/assistants' },
  { path: '**', redirectTo: '' },
];
