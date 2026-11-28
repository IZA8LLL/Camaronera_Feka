import 'zone.js';
import { bootstrapApplication } from '@angular/platform-browser';
import { AppComponent } from './app/app.component';
import { appConfig } from './app/app.config';
import { clearLegacySessionStorage } from './services/auth.service';

clearLegacySessionStorage();

bootstrapApplication(AppComponent, appConfig).catch((err) => console.error(err));
