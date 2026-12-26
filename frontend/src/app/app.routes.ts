import { Routes } from '@angular/router';
import { PeoplePage } from './pages/people-page';
import { PetTab } from './components/pet-tab/pet-tab';
import { Login } from './components/login/login';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'people' },
  { path: 'people', component: PeoplePage, title: 'People · Person Management System' },
  { path: 'pets', component: PetTab, title: 'Pets · Person Management System' },
  { path: 'login', component: Login, title: 'Sign in · Person Management System' },
  { path: '**', redirectTo: 'people' },
];
