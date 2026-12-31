import { Routes } from '@angular/router';
import { PeoplePage } from './pages/people-page';
import { PetTab } from './components/pet-tab/pet-tab';
import { Login } from './components/login/login';
import { authGuard } from './services/auth-guard';
import { SecuritySettings } from './pages/security-settings';
import { PetDetailPage } from './pages/pet-detail-page';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'people' },
  { path: 'people', component: PeoplePage, canActivate: [authGuard], title: 'People · Person Management System' },
  { path: 'pets', component: PetTab, canActivate: [authGuard], title: 'Pets · Person Management System' },
  { path: 'pets/:id', component: PetDetailPage, canActivate: [authGuard], title: 'Pet details · Person Management System' },
  { path: 'security', component: SecuritySettings, canActivate: [authGuard], title: 'Account security · Person Management System' },
  { path: 'login', component: Login, title: 'Sign in · Person Management System' },
  { path: '**', redirectTo: 'people' },
];
