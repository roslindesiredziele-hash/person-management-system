import { Routes } from '@angular/router';
import { PeoplePage } from './pages/people-page';
import { PetTab } from './components/pet-tab/pet-tab';
import { Login } from './components/login/login';
import { authGuard } from './services/auth-guard';
import { SecuritySettings } from './pages/security-settings';
import { PetDetailPage } from './pages/pet-detail-page';
import { PetSharedCarePage } from './pages/pet-shared-care-page';
import { DashboardPage } from './pages/dashboard-page';
import { PrivacySettingsPage } from './pages/privacy-settings-page';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'people' },
  { path: 'people', component: PeoplePage, canActivate: [authGuard], title: 'People · Person Management System' },
  { path: 'dashboard', component: DashboardPage, canActivate: [authGuard], title: 'Care dashboard · Person Management System' },
  { path: 'pets', component: PetTab, canActivate: [authGuard], title: 'Pets · Person Management System' },
  { path: 'pets/:id', component: PetDetailPage, canActivate: [authGuard], title: 'Pet details · Person Management System' },
  { path: 'pets/:id/shared-care', component: PetSharedCarePage, canActivate: [authGuard], title: 'Household and records · Person Management System' },
  { path: 'security', component: SecuritySettings, canActivate: [authGuard], title: 'Account security · Person Management System' },
  { path: 'settings', component: PrivacySettingsPage, canActivate: [authGuard], title: 'Privacy and notifications · Person Management System' },
  { path: 'login', component: Login, title: 'Sign in · Person Management System' },
  { path: '**', redirectTo: 'people' },
];
