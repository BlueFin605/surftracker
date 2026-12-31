import type { Routes } from '@angular/router';
import { authGuard, authReady, landingGuard } from './core/auth/auth-guards';
import { setupGuard, welcomeGuard } from './core/setup/setup';

export const routes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    canActivate: [landingGuard],
    loadComponent: () => import('./features/landing/landing').then((m) => m.Landing),
  },
  { path: 'faq', canActivate: [authReady], loadComponent: () => import('./features/faq/faq').then((m) => m.FaqPage) },
  { path: 'signin', loadComponent: () => import('./features/signin/signin').then((m) => m.Signin) },
  { path: 'callback', loadComponent: () => import('./features/signin/callback').then((m) => m.Callback) },
  {
    path: '',
    canActivateChild: [authGuard],
    children: [
      { path: 'welcome', canActivate: [welcomeGuard], loadComponent: () => import('./features/welcome/welcome').then((m) => m.Welcome) },
      // Not held up by the setup: joining a crew can bring places with it, which makes the setup shorter.
      { path: 'join/:invite', loadComponent: () => import('./features/crew/join').then((m) => m.JoinPage) },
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
      { path: 'profile', loadComponent: () => import('./features/profile/profile').then((m) => m.ProfilePage) },
      { path: 'crew', loadComponent: () => import('./features/crew/crew').then((m) => m.CrewPage) },
      { path: 'assistants', loadComponent: () => import('./features/assistants/assistants').then((m) => m.AssistantsPage) },
      { path: 'places', loadComponent: () => import('./features/places/places').then((m) => m.Places) },
      { path: 'places/new', loadComponent: () => import('./features/places/new-location').then((m) => m.NewLocation) },
      { path: 'places/:locationId', loadComponent: () => import('./features/places/location-page').then((m) => m.LocationPage) },
      { path: 'places/:locationId/spots/:spotId', loadComponent: () => import('./features/places/spot-page').then((m) => m.SpotPage) },
    ],
  },
  { path: '**', redirectTo: '' },
];
