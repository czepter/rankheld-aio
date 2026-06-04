# UI Audit Report

Base URL: http://localhost:9999
Started: 2026-06-03T10:44:08.443Z
Finished: 2026-06-03T10:45:10.848Z

## Summary
- pagesVisited: 7
- linksChecked: 15
- buttonsChecked: 17
- screenshots: 19
- loginOk: true
- securityFindings: 0
- brokenLinks: 0
- deadButtons: 6
- rateLimited: 1
- brokenGraphics: 0
- consoleWarningsOrErrors: 78
- failedResponses: 2
- pageErrors: 0

## Login
- ok: true
- finalUrl: http://localhost:9999/dashboard
- credentialsInUrl: false

## Broken Links

## Buttons With No Observed Effect Or Errors
- missing-on-reload: "Änderungen speichern" on http://localhost:9999/account
- missing-on-reload: "Bestätigung senden" on http://localhost:9999/account
- missing-on-reload: "Toggle" on http://localhost:9999/account
- missing-on-reload: "Toggle" on http://localhost:9999/account
- missing-on-reload: "Toggle" on http://localhost:9999/account
- missing-on-reload: "Passwort aktualisieren" on http://localhost:9999/account

## Security Findings

## Rate Limited / Blocked By HTTP Status
- page: http://localhost:9999/project/ixl917hwg11o0ap0a1ga3770 (429)

## Broken Graphics

## Console / Page Errors
- warning: %ca11y%c Document should have one main landmark
  https://dequeuniversity.com/rules/axe/4.11/landmark-one-main?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  (http://localhost:9999/login)
- warning: %ca11y%c All page content should be contained by landmarks
  https://dequeuniversity.com/rules/axe/4.11/region?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  <span class="text-sm font-bold tracking-tight text-foreground"> Search Console </span> <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">Willkommen zurück</h1> <p class="text-sm text-muted-foreground leading-relaxed mb-6">Melde dich an, um fortzufahren.</p> <div role="group" data-slot="field" class="group/field flex w-full gap-3 data-[invalid=true]:text-destructive flex-col [&>*]:w-full [&>.sr-only]:w-auto" data-invalid="false"> <div class="flex items-center justify-between"> <input type="password" data-slot="input" id="login-password" autocomplete="current-password" aria-invalid="false" placeholder="Dein Passwort" name="password" class="file:text-foreground..."> <p class="mt-5 text-center text-[13px] text-muted-foreground">Bereits ein Konto? <a href="/register" class="text-foreground font-medium hover:text-primary transition-colors ml-1">Konto erstellen → </a></p> (http://localhost:9999/login)
- warning: %chints:htmlValidate:warn%c [html-validate] element-permitted-content at inline:290:17 - <button> element is not permitted as a descendant of <a> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/dashboard)
- warning: %chints:htmlValidate:warn%c [html-validate] element-permitted-content at inline:290:17 - <button> element is not permitted as a descendant of <a> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/dashboard)
- warning: %chints:htmlValidate:warn%c [html-validate] element-permitted-content at inline:290:17 - <button> element is not permitted as a descendant of <a> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/dashboard)
- warning: %chints:htmlValidate:warn%c [html-validate] element-permitted-content at inline:290:17 - <button> element is not permitted as a descendant of <a> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/dashboard)
- warning: %chints:htmlValidate:warn%c [html-validate] element-permitted-content at inline:298:17 - <button> element is not permitted as a descendant of <a> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:425:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:497:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:572:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/account)
- warning: %cssr:warn%c [Vue Router warn]: No match found for location with path "/api/gsc/oauth-start?projectCuid=ixl917hwg11o0ap0a1ga3770" 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      
  at warn$1 (node_modules/.pnpm/vue-router@5.0.7_@vue+compiler-sfc@3.5.34_pinia@3.0.4_typescript@6.0.3_vue@3.5.34_typescript@_ogipctt7iz4qtkjqohvj2h6gli/node_modules/vue-router/dist/devtools-BuSwVM2w.js)
  at Object.resolve (node_modules/.pnpm/vue-router@5.0.7_@vue+compiler-sfc@3.5.34_pinia@3.0.4_typescript@6.0.3_vue@3.5.34_typescript@_ogipctt7iz4qtkjqohvj2h6gli/node_modules/vue-router/dist/vue-router.js)
  at ComputedRefImpl.fn (node_modules/.pnpm/vue-router@5.0.7_@vue+compiler-sfc@3.5.34_pinia@3.0.4_typescript@6.0.3_vue@3.5.34_typescript@_ogipctt7iz4qtkjqohvj2h6gli/node_modules/vue-router/dist/vue-router.js)
 (http://localhost:9999/project/ixl917hwg11o0ap0a1ga3770)
- warning: %chints:htmlValidate:warn%c [html-validate] element-permitted-content at inline:289:17 - <button> element is not permitted as a descendant of <a> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/project/ixl917hwg11o0ap0a1ga3770)
- warning: %chints:htmlValidate:warn%c [html-validate] no-unknown-elements at inline:497:23 - Unknown element <NuxtLink> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/project/ixl917hwg11o0ap0a1ga3770)
- warning: %chints:htmlValidate:warn%c [html-validate] element-name at inline:497:24 - <NuxtLink> is not a valid element name 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/project/ixl917hwg11o0ap0a1ga3770)
- warning: %chints:htmlValidate:warn%c [html-validate] no-unknown-elements at inline:501:16 - Unknown element <NuxtLink> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/project/ixl917hwg11o0ap0a1ga3770)
- warning: %chints:htmlValidate:warn%c [html-validate] element-name at inline:501:17 - <NuxtLink> is not a valid element name 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/project/ixl917hwg11o0ap0a1ga3770)
- warning: %chints:htmlValidate:warn%c [html-validate] no-unknown-elements at inline:505:16 - Unknown element <NuxtLink> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/project/ixl917hwg11o0ap0a1ga3770)
- warning: %chints:htmlValidate:warn%c [html-validate] element-name at inline:505:17 - <NuxtLink> is not a valid element name 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/project/ixl917hwg11o0ap0a1ga3770)
- warning: [Vue Router warn]: No match found for location with path "/api/gsc/oauth-start?projectCuid=ixl917hwg11o0ap0a1ga3770" (http://localhost:9999/project/ixl917hwg11o0ap0a1ga3770)
- warning: [Vue Router warn]: No match found for location with path "/api/gsc/oauth-start?projectCuid=ixl917hwg11o0ap0a1ga3770" (http://localhost:9999/project/ixl917hwg11o0ap0a1ga3770)
- warning: %chints:htmlValidate:warn%c [html-validate] element-permitted-content at inline:290:17 - <button> element is not permitted as a descendant of <a> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/dashboard)
- warning: %chints:htmlValidate:warn%c [html-validate] element-permitted-content at inline:290:17 - <button> element is not permitted as a descendant of <a> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/dashboard)
- warning: %chints:hydration:warn%c [hydration] Component Input at /Users/christian/www/rankheld/rankheld-aio/app/components/ui/input/Input.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/dashboard)
- warning: %chints:hydration:warn%c [hydration] Component Input at /Users/christian/www/rankheld/rankheld-aio/app/components/ui/input/Input.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/dashboard)
- warning: %chints:hydration:warn%c [hydration] Component Button at /Users/christian/www/rankheld/rankheld-aio/app/components/ui/button/Button.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/dashboard)
- warning: %chints:htmlValidate:warn%c [html-validate] element-permitted-content at inline:298:17 - <button> element is not permitted as a descendant of <a> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:425:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:497:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:572:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/account)
- warning: %chints:htmlValidate:warn%c [html-validate] element-permitted-content at inline:290:17 - <button> element is not permitted as a descendant of <a> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/dashboard)
- warning: %chints:htmlValidate:warn%c [html-validate] element-permitted-content at inline:298:17 - <button> element is not permitted as a descendant of <a> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:425:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:497:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:572:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/account)
- warning: %chints:htmlValidate:warn%c [html-validate] element-permitted-content at inline:290:17 - <button> element is not permitted as a descendant of <a> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/dashboard)
- warning: %chints:htmlValidate:warn%c [html-validate] element-permitted-content at inline:298:17 - <button> element is not permitted as a descendant of <a> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:425:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:497:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:572:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/account)
- warning: %chints:htmlValidate:warn%c [html-validate] element-permitted-content at inline:298:17 - <button> element is not permitted as a descendant of <a> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:425:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:497:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:572:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/account)
- warning: %chints:htmlValidate:warn%c [html-validate] element-permitted-content at inline:298:17 - <button> element is not permitted as a descendant of <a> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:425:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:497:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:572:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/account)
- warning: %ca11y%c Document should have one main landmark
  https://dequeuniversity.com/rules/axe/4.11/landmark-one-main?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  (http://localhost:9999/login?redirect=/admin)
- warning: %ca11y%c All page content should be contained by landmarks
  https://dequeuniversity.com/rules/axe/4.11/region?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  <span class="text-sm font-bold tracking-tight text-foreground"> Search Console </span> <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">Willkommen zurück</h1> <p class="text-sm text-muted-foreground leading-relaxed mb-6">Melde dich an, um fortzufahren.</p> <div role="group" data-slot="field" class="group/field flex w-full gap-3 data-[invalid=true]:text-destructive flex-col [&>*]:w-full [&>.sr-only]:w-auto" data-invalid="false"> <div class="flex items-center justify-between"> <input type="password" data-slot="input" id="login-password" autocomplete="current-password" aria-invalid="false" placeholder="Dein Passwort" name="password" class="file:text-foreground..."> <p class="mt-5 text-center text-[13px] text-muted-foreground">Bereits ein Konto? <a href="/register" class="text-foreground font-medium hover:text-primary transition-colors ml-1">Konto erstellen → </a></p> (http://localhost:9999/login?redirect=/admin)
- warning: %ca11y%c Document should have one main landmark
  https://dequeuniversity.com/rules/axe/4.11/landmark-one-main?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  (http://localhost:9999/login?redirect=/admin)
- warning: %ca11y%c All page content should be contained by landmarks
  https://dequeuniversity.com/rules/axe/4.11/region?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  <span class="text-sm font-bold tracking-tight text-foreground"> Search Console </span> <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">Willkommen zurück</h1> <p class="text-sm text-muted-foreground leading-relaxed mb-6">Melde dich an, um fortzufahren.</p> <div role="group" data-slot="field" class="group/field flex w-full gap-3 data-[invalid=true]:text-destructive flex-col [&>*]:w-full [&>.sr-only]:w-auto" data-invalid="false"> <div class="flex items-center justify-between"> <input type="password" data-slot="input" id="login-password" autocomplete="current-password" aria-invalid="false" placeholder="Dein Passwort" name="password" class="file:text-foreground..."> <p class="mt-5 text-center text-[13px] text-muted-foreground">Bereits ein Konto? <a href="/register" class="text-foreground font-medium hover:text-primary transition-colors ml-1">Konto erstellen → </a></p> (http://localhost:9999/login?redirect=/admin)
- warning: %chints:hydration:warn%c [hydration] Component FieldError at /Users/christian/www/rankheld/rankheld-aio/app/components/ui/field/FieldError.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/login?redirect=/admin)
- warning: %chints:hydration:warn%c [hydration] Component FieldError at /Users/christian/www/rankheld/rankheld-aio/app/components/ui/field/FieldError.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/login?redirect=/admin)
- warning: %ca11y%c Document should have one main landmark
  https://dequeuniversity.com/rules/axe/4.11/landmark-one-main?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  (http://localhost:9999/login?redirect=/admin)
- warning: %ca11y%c All page content should be contained by landmarks
  https://dequeuniversity.com/rules/axe/4.11/region?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  <span class="text-sm font-bold tracking-tight text-foreground"> Search Console </span> <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">Willkommen zurück</h1> <p class="text-sm text-muted-foreground leading-relaxed mb-6">Melde dich an, um fortzufahren.</p> <div role="group" data-slot="field" class="group/field flex w-full gap-3 data-[invalid=true]:text-destructive flex-col [&>*]:w-full [&>.sr-only]:w-auto" data-invalid="false"> <div class="flex items-center justify-between"> <input type="password" data-slot="input" id="login-password" autocomplete="current-password" aria-invalid="false" placeholder="Dein Passwort" name="password" class="file:text-foreground..."> <p class="mt-5 text-center text-[13px] text-muted-foreground">Bereits ein Konto? <a href="/register" class="text-foreground font-medium hover:text-primary transition-colors ml-1">Konto erstellen → </a></p> (http://localhost:9999/login?redirect=/admin)
- warning: %ca11y%c Document should have one main landmark
  https://dequeuniversity.com/rules/axe/4.11/landmark-one-main?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  (http://localhost:9999/login)
- warning: %ca11y%c All page content should be contained by landmarks
  https://dequeuniversity.com/rules/axe/4.11/region?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  <span class="text-sm font-bold tracking-tight text-foreground"> Search Console </span> <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">Willkommen zurück</h1> <p class="text-sm text-muted-foreground leading-relaxed mb-6">Melde dich an, um fortzufahren.</p> <div role="group" data-slot="field" class="group/field flex w-full gap-3 data-[invalid=true]:text-destructive flex-col [&>*]:w-full [&>.sr-only]:w-auto" data-invalid="false"> <div class="flex items-center justify-between"> <input type="password" data-slot="input" id="login-password" autocomplete="current-password" aria-invalid="false" placeholder="Dein Passwort" name="password" class="file:text-foreground..."> <p class="mt-5 text-center text-[13px] text-muted-foreground">Bereits ein Konto? <a href="/register" class="text-foreground font-medium hover:text-primary transition-colors ml-1">Konto erstellen → </a></p> (http://localhost:9999/login)
- warning: %ca11y%c Document should have one main landmark
  https://dequeuniversity.com/rules/axe/4.11/landmark-one-main?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  (http://localhost:9999/login)
- warning: %ca11y%c All page content should be contained by landmarks
  https://dequeuniversity.com/rules/axe/4.11/region?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  <span class="text-sm font-bold tracking-tight text-foreground"> Search Console </span> <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">Willkommen zurück</h1> <p class="text-sm text-muted-foreground leading-relaxed mb-6">Melde dich an, um fortzufahren.</p> <div role="group" data-slot="field" class="group/field flex w-full gap-3 data-[invalid=true]:text-destructive flex-col [&>*]:w-full [&>.sr-only]:w-auto" data-invalid="false"> <div class="flex items-center justify-between"> <input type="password" data-slot="input" id="login-password" autocomplete="current-password" aria-invalid="false" placeholder="Dein Passwort" name="password" class="file:text-foreground..."> <p class="mt-5 text-center text-[13px] text-muted-foreground">Bereits ein Konto? <a href="/register" class="text-foreground font-medium hover:text-primary transition-colors ml-1">Konto erstellen → </a></p> (http://localhost:9999/login)
- warning: %chints:hydration:warn%c [hydration] Component FieldError at /Users/christian/www/rankheld/rankheld-aio/app/components/ui/field/FieldError.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/login)
- warning: %chints:hydration:warn%c [hydration] Component FieldError at /Users/christian/www/rankheld/rankheld-aio/app/components/ui/field/FieldError.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/login)
- warning: %ca11y%c Document should have one main landmark
  https://dequeuniversity.com/rules/axe/4.11/landmark-one-main?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  (http://localhost:9999/login)
- warning: %ca11y%c All page content should be contained by landmarks
  https://dequeuniversity.com/rules/axe/4.11/region?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  <span class="text-sm font-bold tracking-tight text-foreground"> Search Console </span> <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">Willkommen zurück</h1> <p class="text-sm text-muted-foreground leading-relaxed mb-6">Melde dich an, um fortzufahren.</p> <div role="group" data-slot="field" class="group/field flex w-full gap-3 data-[invalid=true]:text-destructive flex-col [&>*]:w-full [&>.sr-only]:w-auto" data-invalid="false"> <div class="flex items-center justify-between"> <input type="password" data-slot="input" id="login-password" autocomplete="current-password" aria-invalid="false" placeholder="Dein Passwort" name="password" class="file:text-foreground..."> <p class="mt-5 text-center text-[13px] text-muted-foreground">Bereits ein Konto? <a href="/register" class="text-foreground font-medium hover:text-primary transition-colors ml-1">Konto erstellen → </a></p> (http://localhost:9999/login)
- warning: %ca11y%c Document should have one main landmark
  https://dequeuniversity.com/rules/axe/4.11/landmark-one-main?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  (http://localhost:9999/register)
- warning: %ca11y%c All page content should be contained by landmarks
  https://dequeuniversity.com/rules/axe/4.11/region?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  <span class="text-sm font-bold tracking-tight text-foreground"> Search Console </span> <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">Konto erstellen</h1> <p class="text-sm text-muted-foreground leading-relaxed mb-6">Nach der Registrierung senden wir dir eine Bestätigungs-E-Mail.</p> <div role="group" data-slot="field" class="group/field flex w-full gap-3 data-[invalid=true]:text-destructive flex-col [&>*]:w-full [&>.sr-only]:w-auto" data-invalid="false"> <label for="register-password" data-slot="field-label" class="items-center text-sm..."> <input type="password" data-slot="input" id="register-password" autocomplete="new-password" aria-invalid="false" placeholder="Wähle ein starkes Pa..." name="password" class="file:text-foreground..."> <p data-slot="field-description" class="text-muted-foreground text-sm leading-normal font-normal group-has-data-[orientation=horizontal]/field:text-balance last:mt-0 nth-last-2:-mt-1 [[data-variant=legend]+&]:-mt-1.5 [&>a:hover]:text-primary [&>a]:underline [&>a]:underline-offset-4"> <p class="mt-5 text-center text-[13px] text-muted-foreground">Bereits ein Konto? <a href="/login" class="text-foreground font-medium hover:text-primary transition-colors ml-1">Anmelden → </a></p> (http://localhost:9999/register)
- warning: %ca11y%c Document should have one main landmark
  https://dequeuniversity.com/rules/axe/4.11/landmark-one-main?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  (http://localhost:9999/register)
- warning: %ca11y%c All page content should be contained by landmarks
  https://dequeuniversity.com/rules/axe/4.11/region?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  <span class="text-sm font-bold tracking-tight text-foreground"> Search Console </span> <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">Konto erstellen</h1> <p class="text-sm text-muted-foreground leading-relaxed mb-6">Nach der Registrierung senden wir dir eine Bestätigungs-E-Mail.</p> <div role="group" data-slot="field" class="group/field flex w-full gap-3 data-[invalid=true]:text-destructive flex-col [&>*]:w-full [&>.sr-only]:w-auto" data-invalid="false"> <label for="register-password" data-slot="field-label" class="items-center text-sm..."> <input type="password" data-slot="input" id="register-password" autocomplete="new-password" aria-invalid="false" placeholder="Wähle ein starkes Pa..." name="password" class="file:text-foreground..."> <p data-slot="field-description" class="text-muted-foreground text-sm leading-normal font-normal group-has-data-[orientation=horizontal]/field:text-balance last:mt-0 nth-last-2:-mt-1 [[data-variant=legend]+&]:-mt-1.5 [&>a:hover]:text-primary [&>a]:underline [&>a]:underline-offset-4"> <p class="mt-5 text-center text-[13px] text-muted-foreground">Bereits ein Konto? <a href="/login" class="text-foreground font-medium hover:text-primary transition-colors ml-1">Anmelden → </a></p> (http://localhost:9999/register)
- warning: %chints:hydration:warn%c [hydration] Component FieldError at /Users/christian/www/rankheld/rankheld-aio/app/components/ui/field/FieldError.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/register)
- warning: %chints:hydration:warn%c [hydration] Component FieldError at /Users/christian/www/rankheld/rankheld-aio/app/components/ui/field/FieldError.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/register)
- warning: %ca11y%c Document should have one main landmark
  https://dequeuniversity.com/rules/axe/4.11/landmark-one-main?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  (http://localhost:9999/register)
- warning: %ca11y%c All page content should be contained by landmarks
  https://dequeuniversity.com/rules/axe/4.11/region?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  <span class="text-sm font-bold tracking-tight text-foreground"> Search Console </span> <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">Konto erstellen</h1> <p class="text-sm text-muted-foreground leading-relaxed mb-6">Nach der Registrierung senden wir dir eine Bestätigungs-E-Mail.</p> <div role="group" data-slot="field" class="group/field flex w-full gap-3 data-[invalid=true]:text-destructive flex-col [&>*]:w-full [&>.sr-only]:w-auto" data-invalid="false"> <label for="register-password" data-slot="field-label" class="items-center text-sm..."> <input type="password" data-slot="input" id="register-password" autocomplete="new-password" aria-invalid="false" placeholder="Wähle ein starkes Pa..." name="password" class="file:text-foreground..."> <p data-slot="field-description" class="text-muted-foreground text-sm leading-normal font-normal group-has-data-[orientation=horizontal]/field:text-balance last:mt-0 nth-last-2:-mt-1 [[data-variant=legend]+&]:-mt-1.5 [&>a:hover]:text-primary [&>a]:underline [&>a]:underline-offset-4"> <p class="mt-5 text-center text-[13px] text-muted-foreground">Bereits ein Konto? <a href="/login" class="text-foreground font-medium hover:text-primary transition-colors ml-1">Anmelden → </a></p> (http://localhost:9999/register)
- warning: %ca11y%c Document should have one main landmark
  https://dequeuniversity.com/rules/axe/4.11/landmark-one-main?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  (http://localhost:9999/forgot-password)
- warning: %ca11y%c All page content should be contained by landmarks
  https://dequeuniversity.com/rules/axe/4.11/region?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  <span class="text-sm font-bold tracking-tight text-foreground">rankheld</span> <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">Passwort vergessen?</h1> <p class="text-sm text-muted-foreground leading-relaxed mb-6">Gib deine E-Mail-Adresse ein und wir senden dir einen Link zum Zurücksetzen.</p> <div role="group" data-slot="field" class="group/field flex w-full gap-3 data-[invalid=true]:text-destructive flex-col [&>*]:w-full [&>.sr-only]:w-auto" data-invalid="false"> <p class="mt-5 text-center text-[13px] text-muted-foreground"><a href="/login" class="text-foreground font-medium hover:text-primary transition-colors"> ← Zurück zur Anmeldung</a></p> (http://localhost:9999/forgot-password)
- error: Failed to load resource: the server responded with a status of 429 (Too Many Requests) (http://localhost:9999/forgot-password)
- warning: %ca11y%c Document should have one main landmark
  https://dequeuniversity.com/rules/axe/4.11/landmark-one-main?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  (http://localhost:9999/forgot-password)
- warning: %ca11y%c All page content should be contained by landmarks
  https://dequeuniversity.com/rules/axe/4.11/region?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  <span class="text-sm font-bold tracking-tight text-foreground">rankheld</span> <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">Passwort vergessen?</h1> <p class="text-sm text-muted-foreground leading-relaxed mb-6">Gib deine E-Mail-Adresse ein und wir senden dir einen Link zum Zurücksetzen.</p> <div role="group" data-slot="field" class="group/field flex w-full gap-3 data-[invalid=true]:text-destructive flex-col [&>*]:w-full [&>.sr-only]:w-auto" data-invalid="false"> <p class="mt-5 text-center text-[13px] text-muted-foreground"><a href="/login" class="text-foreground font-medium hover:text-primary transition-colors"> ← Zurück zur Anmeldung</a></p> (http://localhost:9999/forgot-password)
- error: Failed to load resource: the server responded with a status of 429 (Too Many Requests) (http://localhost:9999/project/ixl917hwg11o0ap0a1ga3770)
- warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing. (http://localhost:9999/project/ixl917hwg11o0ap0a1ga3770)

## Failed Responses
- 429: http://localhost:9999/api/auth/get-session (button:Link senden)
- 429: http://localhost:9999/project/ixl917hwg11o0ap0a1ga3770 (/project/ixl917hwg11o0ap0a1ga3770)

## Screenshots
- screenshots/audit-2026-06-03T10-44-08/00-after-login.png
- screenshots/audit-2026-06-03T10-44-08/01--dashboard.png
- screenshots/audit-2026-06-03T10-44-08/button-50mm-freunde-1.png
- screenshots/audit-2026-06-03T10-44-08/button-Property-hinzuf-gen-2.png
- screenshots/audit-2026-06-03T10-44-08/02--account.png
- screenshots/audit-2026-06-03T10-44-08/button-50mm-freunde-3.png
- screenshots/audit-2026-06-03T10-44-08/button-Abmelden-4.png
- screenshots/audit-2026-06-03T10-44-08/03--login-redirect-admin.png
- screenshots/audit-2026-06-03T10-44-08/button-Toggle-11.png
- screenshots/audit-2026-06-03T10-44-08/button-Anmelden-12.png
- screenshots/audit-2026-06-03T10-44-08/04--login.png
- screenshots/audit-2026-06-03T10-44-08/button-Toggle-13.png
- screenshots/audit-2026-06-03T10-44-08/button-Anmelden-14.png
- screenshots/audit-2026-06-03T10-44-08/05--register.png
- screenshots/audit-2026-06-03T10-44-08/button-Toggle-15.png
- screenshots/audit-2026-06-03T10-44-08/button-Konto-erstellen-16.png
- screenshots/audit-2026-06-03T10-44-08/06--forgot-password.png
- screenshots/audit-2026-06-03T10-44-08/button-Link-senden-17.png
- screenshots/audit-2026-06-03T10-44-08/07--project-ixl917hwg11o0ap0a1ga3770.png

## Skipped

