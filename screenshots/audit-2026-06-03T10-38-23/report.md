# UI Audit Report

Base URL: http://localhost:10000
Started: 2026-06-03T10:38:23.481Z
Finished: 2026-06-03T10:39:09.500Z

## Summary
- pagesVisited: 6
- linksChecked: 10
- buttonsChecked: 11
- screenshots: 18
- loginOk: false
- securityFindings: 1
- brokenLinks: 0
- deadButtons: 0
- brokenGraphics: 0
- consoleWarningsOrErrors: 47
- failedResponses: 0
- pageErrors: 0

## Login
- ok: false
- finalUrl: http://localhost:10000/login?email=<redacted>&password=<redacted>
- credentialsInUrl: true

## Broken Links

## Buttons With No Observed Effect Or Errors

## Security Findings
- credentials-in-url: Login form submission exposed credential fields in the URL query string. (http://localhost:10000/login?email=<redacted>&password=<redacted>)

## Broken Graphics

## Console / Page Errors
- warning: %ca11y%c Document should have one main landmark
  https://dequeuniversity.com/rules/axe/4.11/landmark-one-main?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  (http://localhost:10000/login?email=<redacted>&password=<redacted>)
- warning: %ca11y%c All page content should be contained by landmarks
  https://dequeuniversity.com/rules/axe/4.11/region?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  <span class="text-sm font-bold tracking-tight text-foreground"> Search Console </span> <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">Willkommen zurück</h1> <p class="text-sm text-muted-foreground leading-relaxed mb-6">Melde dich an, um fortzufahren.</p> <div role="group" data-slot="field" class="group/field flex w-full gap-3 data-[invalid=true]:text-destructive flex-col [&>*]:w-full [&>.sr-only]:w-auto" data-invalid="false"> <div class="flex items-center justify-between"> <input type="password" data-slot="input" id="login-password" autocomplete="current-password" aria-invalid="false" placeholder="Dein Passwort" name="password" class="file:text-foreground..." style=""> <p class="mt-5 text-center text-[13px] text-muted-foreground">Bereits ein Konto? <a href="/register" class="text-foreground font-medium hover:text-primary transition-colors ml-1">Konto erstellen → </a></p> (http://localhost:10000/login?email=<redacted>&password=<redacted>)
- warning: %ca11y%c Document should have one main landmark
  https://dequeuniversity.com/rules/axe/4.11/landmark-one-main?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  (http://localhost:10000/login?redirect=/dashboard)
- warning: %ca11y%c All page content should be contained by landmarks
  https://dequeuniversity.com/rules/axe/4.11/region?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  <span class="text-sm font-bold tracking-tight text-foreground"> Search Console </span> <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">Willkommen zurück</h1> <p class="text-sm text-muted-foreground leading-relaxed mb-6">Melde dich an, um fortzufahren.</p> <div role="group" data-slot="field" class="group/field flex w-full gap-3 data-[invalid=true]:text-destructive flex-col [&>*]:w-full [&>.sr-only]:w-auto" data-invalid="false"> <div class="flex items-center justify-between"> <input type="password" data-slot="input" id="login-password" autocomplete="current-password" aria-invalid="false" placeholder="Dein Passwort" name="password" class="file:text-foreground..."> <p class="mt-5 text-center text-[13px] text-muted-foreground">Bereits ein Konto? <a href="/register" class="text-foreground font-medium hover:text-primary transition-colors ml-1">Konto erstellen → </a></p> (http://localhost:10000/login?redirect=/dashboard)
- warning: %ca11y%c Document should have one main landmark
  https://dequeuniversity.com/rules/axe/4.11/landmark-one-main?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  (http://localhost:10000/login?redirect=/dashboard)
- warning: %ca11y%c All page content should be contained by landmarks
  https://dequeuniversity.com/rules/axe/4.11/region?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  <span class="text-sm font-bold tracking-tight text-foreground"> Search Console </span> <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">Willkommen zurück</h1> <p class="text-sm text-muted-foreground leading-relaxed mb-6">Melde dich an, um fortzufahren.</p> <div role="group" data-slot="field" class="group/field flex w-full gap-3 data-[invalid=true]:text-destructive flex-col [&>*]:w-full [&>.sr-only]:w-auto" data-invalid="false"> <div class="flex items-center justify-between"> <input type="password" data-slot="input" id="login-password" autocomplete="current-password" aria-invalid="false" placeholder="Dein Passwort" name="password" class="file:text-foreground..."> <p class="mt-5 text-center text-[13px] text-muted-foreground">Bereits ein Konto? <a href="/register" class="text-foreground font-medium hover:text-primary transition-colors ml-1">Konto erstellen → </a></p> (http://localhost:10000/login?redirect=/dashboard)
- warning: %chints:hydration:warn%c [hydration] Component FieldError at /Users/christian/www/rankheld/rankheld-aio/app/components/ui/field/FieldError.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/login?redirect=/dashboard)
- warning: %chints:hydration:warn%c [hydration] Component FieldError at /Users/christian/www/rankheld/rankheld-aio/app/components/ui/field/FieldError.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/login?redirect=/dashboard)
- warning: %ca11y%c Document should have one main landmark
  https://dequeuniversity.com/rules/axe/4.11/landmark-one-main?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  (http://localhost:10000/login?redirect=/dashboard)
- warning: %ca11y%c All page content should be contained by landmarks
  https://dequeuniversity.com/rules/axe/4.11/region?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  <span class="text-sm font-bold tracking-tight text-foreground"> Search Console </span> <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">Willkommen zurück</h1> <p class="text-sm text-muted-foreground leading-relaxed mb-6">Melde dich an, um fortzufahren.</p> <div role="group" data-slot="field" class="group/field flex w-full gap-3 data-[invalid=true]:text-destructive flex-col [&>*]:w-full [&>.sr-only]:w-auto" data-invalid="false"> <div class="flex items-center justify-between"> <input type="password" data-slot="input" id="login-password" autocomplete="current-password" aria-invalid="false" placeholder="Dein Passwort" name="password" class="file:text-foreground..."> <p class="mt-5 text-center text-[13px] text-muted-foreground">Bereits ein Konto? <a href="/register" class="text-foreground font-medium hover:text-primary transition-colors ml-1">Konto erstellen → </a></p> (http://localhost:10000/login?redirect=/dashboard)
- warning: %ca11y%c Document should have one main landmark
  https://dequeuniversity.com/rules/axe/4.11/landmark-one-main?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  (http://localhost:10000/login?redirect=/account)
- warning: %ca11y%c All page content should be contained by landmarks
  https://dequeuniversity.com/rules/axe/4.11/region?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  <span class="text-sm font-bold tracking-tight text-foreground"> Search Console </span> <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">Willkommen zurück</h1> <p class="text-sm text-muted-foreground leading-relaxed mb-6">Melde dich an, um fortzufahren.</p> <div role="group" data-slot="field" class="group/field flex w-full gap-3 data-[invalid=true]:text-destructive flex-col [&>*]:w-full [&>.sr-only]:w-auto" data-invalid="false"> <div class="flex items-center justify-between"> <input type="password" data-slot="input" id="login-password" autocomplete="current-password" aria-invalid="false" placeholder="Dein Passwort" name="password" class="file:text-foreground..."> <p class="mt-5 text-center text-[13px] text-muted-foreground">Bereits ein Konto? <a href="/register" class="text-foreground font-medium hover:text-primary transition-colors ml-1">Konto erstellen → </a></p> (http://localhost:10000/login?redirect=/account)
- warning: %ca11y%c Document should have one main landmark
  https://dequeuniversity.com/rules/axe/4.11/landmark-one-main?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  (http://localhost:10000/login?redirect=/account)
- warning: %ca11y%c All page content should be contained by landmarks
  https://dequeuniversity.com/rules/axe/4.11/region?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  <span class="text-sm font-bold tracking-tight text-foreground"> Search Console </span> <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">Willkommen zurück</h1> <p class="text-sm text-muted-foreground leading-relaxed mb-6">Melde dich an, um fortzufahren.</p> <div role="group" data-slot="field" class="group/field flex w-full gap-3 data-[invalid=true]:text-destructive flex-col [&>*]:w-full [&>.sr-only]:w-auto" data-invalid="false"> <div class="flex items-center justify-between"> <input type="password" data-slot="input" id="login-password" autocomplete="current-password" aria-invalid="false" placeholder="Dein Passwort" name="password" class="file:text-foreground..."> <p class="mt-5 text-center text-[13px] text-muted-foreground">Bereits ein Konto? <a href="/register" class="text-foreground font-medium hover:text-primary transition-colors ml-1">Konto erstellen → </a></p> (http://localhost:10000/login?redirect=/account)
- warning: %chints:hydration:warn%c [hydration] Component FieldError at /Users/christian/www/rankheld/rankheld-aio/app/components/ui/field/FieldError.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/login?redirect=/account)
- warning: %chints:hydration:warn%c [hydration] Component FieldError at /Users/christian/www/rankheld/rankheld-aio/app/components/ui/field/FieldError.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/login?redirect=/account)
- warning: %ca11y%c Document should have one main landmark
  https://dequeuniversity.com/rules/axe/4.11/landmark-one-main?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  (http://localhost:10000/login?redirect=/account)
- warning: %ca11y%c All page content should be contained by landmarks
  https://dequeuniversity.com/rules/axe/4.11/region?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  <span class="text-sm font-bold tracking-tight text-foreground"> Search Console </span> <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">Willkommen zurück</h1> <p class="text-sm text-muted-foreground leading-relaxed mb-6">Melde dich an, um fortzufahren.</p> <div role="group" data-slot="field" class="group/field flex w-full gap-3 data-[invalid=true]:text-destructive flex-col [&>*]:w-full [&>.sr-only]:w-auto" data-invalid="false"> <div class="flex items-center justify-between"> <input type="password" data-slot="input" id="login-password" autocomplete="current-password" aria-invalid="false" placeholder="Dein Passwort" name="password" class="file:text-foreground..."> <p class="mt-5 text-center text-[13px] text-muted-foreground">Bereits ein Konto? <a href="/register" class="text-foreground font-medium hover:text-primary transition-colors ml-1">Konto erstellen → </a></p> (http://localhost:10000/login?redirect=/account)
- warning: %ca11y%c Document should have one main landmark
  https://dequeuniversity.com/rules/axe/4.11/landmark-one-main?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  (http://localhost:10000/login?redirect=/admin)
- warning: %ca11y%c All page content should be contained by landmarks
  https://dequeuniversity.com/rules/axe/4.11/region?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  <span class="text-sm font-bold tracking-tight text-foreground"> Search Console </span> <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">Willkommen zurück</h1> <p class="text-sm text-muted-foreground leading-relaxed mb-6">Melde dich an, um fortzufahren.</p> <div role="group" data-slot="field" class="group/field flex w-full gap-3 data-[invalid=true]:text-destructive flex-col [&>*]:w-full [&>.sr-only]:w-auto" data-invalid="false"> <div class="flex items-center justify-between"> <input type="password" data-slot="input" id="login-password" autocomplete="current-password" aria-invalid="false" placeholder="Dein Passwort" name="password" class="file:text-foreground..."> <p class="mt-5 text-center text-[13px] text-muted-foreground">Bereits ein Konto? <a href="/register" class="text-foreground font-medium hover:text-primary transition-colors ml-1">Konto erstellen → </a></p> (http://localhost:10000/login?redirect=/admin)
- warning: %ca11y%c Document should have one main landmark
  https://dequeuniversity.com/rules/axe/4.11/landmark-one-main?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  (http://localhost:10000/login?redirect=/admin)
- warning: %ca11y%c All page content should be contained by landmarks
  https://dequeuniversity.com/rules/axe/4.11/region?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  <span class="text-sm font-bold tracking-tight text-foreground"> Search Console </span> <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">Willkommen zurück</h1> <p class="text-sm text-muted-foreground leading-relaxed mb-6">Melde dich an, um fortzufahren.</p> <div role="group" data-slot="field" class="group/field flex w-full gap-3 data-[invalid=true]:text-destructive flex-col [&>*]:w-full [&>.sr-only]:w-auto" data-invalid="false"> <div class="flex items-center justify-between"> <input type="password" data-slot="input" id="login-password" autocomplete="current-password" aria-invalid="false" placeholder="Dein Passwort" name="password" class="file:text-foreground..."> <p class="mt-5 text-center text-[13px] text-muted-foreground">Bereits ein Konto? <a href="/register" class="text-foreground font-medium hover:text-primary transition-colors ml-1">Konto erstellen → </a></p> (http://localhost:10000/login?redirect=/admin)
- warning: %chints:hydration:warn%c [hydration] Component FieldError at /Users/christian/www/rankheld/rankheld-aio/app/components/ui/field/FieldError.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/login?redirect=/admin)
- warning: %chints:hydration:warn%c [hydration] Component FieldError at /Users/christian/www/rankheld/rankheld-aio/app/components/ui/field/FieldError.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/login?redirect=/admin)
- warning: %ca11y%c Document should have one main landmark
  https://dequeuniversity.com/rules/axe/4.11/landmark-one-main?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  (http://localhost:10000/login?redirect=/admin)
- warning: %ca11y%c All page content should be contained by landmarks
  https://dequeuniversity.com/rules/axe/4.11/region?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  <span class="text-sm font-bold tracking-tight text-foreground"> Search Console </span> <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">Willkommen zurück</h1> <p class="text-sm text-muted-foreground leading-relaxed mb-6">Melde dich an, um fortzufahren.</p> <div role="group" data-slot="field" class="group/field flex w-full gap-3 data-[invalid=true]:text-destructive flex-col [&>*]:w-full [&>.sr-only]:w-auto" data-invalid="false"> <div class="flex items-center justify-between"> <input type="password" data-slot="input" id="login-password" autocomplete="current-password" aria-invalid="false" placeholder="Dein Passwort" name="password" class="file:text-foreground..."> <p class="mt-5 text-center text-[13px] text-muted-foreground">Bereits ein Konto? <a href="/register" class="text-foreground font-medium hover:text-primary transition-colors ml-1">Konto erstellen → </a></p> (http://localhost:10000/login?redirect=/admin)
- warning: %ca11y%c Document should have one main landmark
  https://dequeuniversity.com/rules/axe/4.11/landmark-one-main?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  (http://localhost:10000/login)
- warning: %ca11y%c All page content should be contained by landmarks
  https://dequeuniversity.com/rules/axe/4.11/region?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  <span class="text-sm font-bold tracking-tight text-foreground"> Search Console </span> <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">Willkommen zurück</h1> <p class="text-sm text-muted-foreground leading-relaxed mb-6">Melde dich an, um fortzufahren.</p> <div role="group" data-slot="field" class="group/field flex w-full gap-3 data-[invalid=true]:text-destructive flex-col [&>*]:w-full [&>.sr-only]:w-auto" data-invalid="false"> <div class="flex items-center justify-between"> <input type="password" data-slot="input" id="login-password" autocomplete="current-password" aria-invalid="false" placeholder="Dein Passwort" name="password" class="file:text-foreground..."> <p class="mt-5 text-center text-[13px] text-muted-foreground">Bereits ein Konto? <a href="/register" class="text-foreground font-medium hover:text-primary transition-colors ml-1">Konto erstellen → </a></p> (http://localhost:10000/login)
- warning: %ca11y%c Document should have one main landmark
  https://dequeuniversity.com/rules/axe/4.11/landmark-one-main?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  (http://localhost:10000/login)
- warning: %ca11y%c All page content should be contained by landmarks
  https://dequeuniversity.com/rules/axe/4.11/region?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  <span class="text-sm font-bold tracking-tight text-foreground"> Search Console </span> <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">Willkommen zurück</h1> <p class="text-sm text-muted-foreground leading-relaxed mb-6">Melde dich an, um fortzufahren.</p> <div role="group" data-slot="field" class="group/field flex w-full gap-3 data-[invalid=true]:text-destructive flex-col [&>*]:w-full [&>.sr-only]:w-auto" data-invalid="false"> <div class="flex items-center justify-between"> <input type="password" data-slot="input" id="login-password" autocomplete="current-password" aria-invalid="false" placeholder="Dein Passwort" name="password" class="file:text-foreground..."> <p class="mt-5 text-center text-[13px] text-muted-foreground">Bereits ein Konto? <a href="/register" class="text-foreground font-medium hover:text-primary transition-colors ml-1">Konto erstellen → </a></p> (http://localhost:10000/login)
- warning: %chints:hydration:warn%c [hydration] Component FieldError at /Users/christian/www/rankheld/rankheld-aio/app/components/ui/field/FieldError.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/login)
- warning: %chints:hydration:warn%c [hydration] Component FieldError at /Users/christian/www/rankheld/rankheld-aio/app/components/ui/field/FieldError.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/login)
- warning: %ca11y%c Document should have one main landmark
  https://dequeuniversity.com/rules/axe/4.11/landmark-one-main?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  (http://localhost:10000/login)
- warning: %ca11y%c All page content should be contained by landmarks
  https://dequeuniversity.com/rules/axe/4.11/region?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  <span class="text-sm font-bold tracking-tight text-foreground"> Search Console </span> <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">Willkommen zurück</h1> <p class="text-sm text-muted-foreground leading-relaxed mb-6">Melde dich an, um fortzufahren.</p> <div role="group" data-slot="field" class="group/field flex w-full gap-3 data-[invalid=true]:text-destructive flex-col [&>*]:w-full [&>.sr-only]:w-auto" data-invalid="false"> <div class="flex items-center justify-between"> <input type="password" data-slot="input" id="login-password" autocomplete="current-password" aria-invalid="false" placeholder="Dein Passwort" name="password" class="file:text-foreground..."> <p class="mt-5 text-center text-[13px] text-muted-foreground">Bereits ein Konto? <a href="/register" class="text-foreground font-medium hover:text-primary transition-colors ml-1">Konto erstellen → </a></p> (http://localhost:10000/login)
- warning: %ca11y%c Document should have one main landmark
  https://dequeuniversity.com/rules/axe/4.11/landmark-one-main?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  (http://localhost:10000/register)
- warning: %ca11y%c All page content should be contained by landmarks
  https://dequeuniversity.com/rules/axe/4.11/region?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  <span class="text-sm font-bold tracking-tight text-foreground"> Search Console </span> <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">Konto erstellen</h1> <p class="text-sm text-muted-foreground leading-relaxed mb-6">Nach der Registrierung senden wir dir eine Bestätigungs-E-Mail.</p> <div role="group" data-slot="field" class="group/field flex w-full gap-3 data-[invalid=true]:text-destructive flex-col [&>*]:w-full [&>.sr-only]:w-auto" data-invalid="false"> <label for="register-password" data-slot="field-label" class="items-center text-sm..."> <input type="password" data-slot="input" id="register-password" autocomplete="new-password" aria-invalid="false" placeholder="Wähle ein starkes Pa..." name="password" class="file:text-foreground..."> <p data-slot="field-description" class="text-muted-foreground text-sm leading-normal font-normal group-has-data-[orientation=horizontal]/field:text-balance last:mt-0 nth-last-2:-mt-1 [[data-variant=legend]+&]:-mt-1.5 [&>a:hover]:text-primary [&>a]:underline [&>a]:underline-offset-4"> <p class="mt-5 text-center text-[13px] text-muted-foreground">Bereits ein Konto? <a href="/login" class="text-foreground font-medium hover:text-primary transition-colors ml-1">Anmelden → </a></p> (http://localhost:10000/register)
- warning: %ca11y%c Document should have one main landmark
  https://dequeuniversity.com/rules/axe/4.11/landmark-one-main?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  (http://localhost:10000/register)
- warning: %ca11y%c All page content should be contained by landmarks
  https://dequeuniversity.com/rules/axe/4.11/region?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  <span class="text-sm font-bold tracking-tight text-foreground"> Search Console </span> <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">Konto erstellen</h1> <p class="text-sm text-muted-foreground leading-relaxed mb-6">Nach der Registrierung senden wir dir eine Bestätigungs-E-Mail.</p> <div role="group" data-slot="field" class="group/field flex w-full gap-3 data-[invalid=true]:text-destructive flex-col [&>*]:w-full [&>.sr-only]:w-auto" data-invalid="false"> <label for="register-password" data-slot="field-label" class="items-center text-sm..."> <input type="password" data-slot="input" id="register-password" autocomplete="new-password" aria-invalid="false" placeholder="Wähle ein starkes Pa..." name="password" class="file:text-foreground..."> <p data-slot="field-description" class="text-muted-foreground text-sm leading-normal font-normal group-has-data-[orientation=horizontal]/field:text-balance last:mt-0 nth-last-2:-mt-1 [[data-variant=legend]+&]:-mt-1.5 [&>a:hover]:text-primary [&>a]:underline [&>a]:underline-offset-4"> <p class="mt-5 text-center text-[13px] text-muted-foreground">Bereits ein Konto? <a href="/login" class="text-foreground font-medium hover:text-primary transition-colors ml-1">Anmelden → </a></p> (http://localhost:10000/register)
- warning: %chints:hydration:warn%c [hydration] Component FieldError at /Users/christian/www/rankheld/rankheld-aio/app/components/ui/field/FieldError.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/register)
- warning: %chints:hydration:warn%c [hydration] Component FieldError at /Users/christian/www/rankheld/rankheld-aio/app/components/ui/field/FieldError.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/register)
- warning: %ca11y%c Document should have one main landmark
  https://dequeuniversity.com/rules/axe/4.11/landmark-one-main?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  (http://localhost:10000/register)
- warning: %ca11y%c All page content should be contained by landmarks
  https://dequeuniversity.com/rules/axe/4.11/region?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  <span class="text-sm font-bold tracking-tight text-foreground"> Search Console </span> <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">Konto erstellen</h1> <p class="text-sm text-muted-foreground leading-relaxed mb-6">Nach der Registrierung senden wir dir eine Bestätigungs-E-Mail.</p> <div role="group" data-slot="field" class="group/field flex w-full gap-3 data-[invalid=true]:text-destructive flex-col [&>*]:w-full [&>.sr-only]:w-auto" data-invalid="false"> <label for="register-password" data-slot="field-label" class="items-center text-sm..."> <input type="password" data-slot="input" id="register-password" autocomplete="new-password" aria-invalid="false" placeholder="Wähle ein starkes Pa..." name="password" class="file:text-foreground..."> <p data-slot="field-description" class="text-muted-foreground text-sm leading-normal font-normal group-has-data-[orientation=horizontal]/field:text-balance last:mt-0 nth-last-2:-mt-1 [[data-variant=legend]+&]:-mt-1.5 [&>a:hover]:text-primary [&>a]:underline [&>a]:underline-offset-4"> <p class="mt-5 text-center text-[13px] text-muted-foreground">Bereits ein Konto? <a href="/login" class="text-foreground font-medium hover:text-primary transition-colors ml-1">Anmelden → </a></p> (http://localhost:10000/register)
- warning: %ca11y%c Document should have one main landmark
  https://dequeuniversity.com/rules/axe/4.11/landmark-one-main?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  (http://localhost:10000/forgot-password)
- warning: %ca11y%c All page content should be contained by landmarks
  https://dequeuniversity.com/rules/axe/4.11/region?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  <span class="text-sm font-bold tracking-tight text-foreground">rankheld</span> <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">Passwort vergessen?</h1> <p class="text-sm text-muted-foreground leading-relaxed mb-6">Gib deine E-Mail-Adresse ein und wir senden dir einen Link zum Zurücksetzen.</p> <div role="group" data-slot="field" class="group/field flex w-full gap-3 data-[invalid=true]:text-destructive flex-col [&>*]:w-full [&>.sr-only]:w-auto" data-invalid="false"> <p class="mt-5 text-center text-[13px] text-muted-foreground"><a href="/login" class="text-foreground font-medium hover:text-primary transition-colors"> ← Zurück zur Anmeldung</a></p> (http://localhost:10000/forgot-password)
- warning: %chints:hydration:warn%c [hydration] Component FieldError at /Users/christian/www/rankheld/rankheld-aio/app/components/ui/field/FieldError.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/forgot-password)
- warning: %ca11y%c Document should have one main landmark
  https://dequeuniversity.com/rules/axe/4.11/landmark-one-main?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  (http://localhost:10000/forgot-password)
- warning: %ca11y%c All page content should be contained by landmarks
  https://dequeuniversity.com/rules/axe/4.11/region?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  <span class="text-sm font-bold tracking-tight text-foreground">rankheld</span> <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">Passwort vergessen?</h1> <p class="text-sm text-muted-foreground leading-relaxed mb-6">Gib deine E-Mail-Adresse ein und wir senden dir einen Link zum Zurücksetzen.</p> <div role="group" data-slot="field" class="group/field flex w-full gap-3 data-[invalid=true]:text-destructive flex-col [&>*]:w-full [&>.sr-only]:w-auto" data-invalid="false"> <p class="mt-5 text-center text-[13px] text-muted-foreground"><a href="/login" class="text-foreground font-medium hover:text-primary transition-colors"> ← Zurück zur Anmeldung</a></p> (http://localhost:10000/forgot-password)

## Failed Responses

## Screenshots
- screenshots/audit-2026-06-03T10-38-23/00-after-login.png
- screenshots/audit-2026-06-03T10-38-23/01--login-redirect-dashboard.png
- screenshots/audit-2026-06-03T10-38-23/button-Toggle-1.png
- screenshots/audit-2026-06-03T10-38-23/button-Anmelden-2.png
- screenshots/audit-2026-06-03T10-38-23/02--login-redirect-account.png
- screenshots/audit-2026-06-03T10-38-23/button-Toggle-3.png
- screenshots/audit-2026-06-03T10-38-23/button-Anmelden-4.png
- screenshots/audit-2026-06-03T10-38-23/03--login-redirect-admin.png
- screenshots/audit-2026-06-03T10-38-23/button-Toggle-5.png
- screenshots/audit-2026-06-03T10-38-23/button-Anmelden-6.png
- screenshots/audit-2026-06-03T10-38-23/04--login.png
- screenshots/audit-2026-06-03T10-38-23/button-Toggle-7.png
- screenshots/audit-2026-06-03T10-38-23/button-Anmelden-8.png
- screenshots/audit-2026-06-03T10-38-23/05--register.png
- screenshots/audit-2026-06-03T10-38-23/button-Toggle-9.png
- screenshots/audit-2026-06-03T10-38-23/button-Konto-erstellen-10.png
- screenshots/audit-2026-06-03T10-38-23/06--forgot-password.png
- screenshots/audit-2026-06-03T10-38-23/button-Link-senden-11.png

## Skipped

