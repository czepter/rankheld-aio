# UI Audit Report

Base URL: http://localhost:10000
Started: 2026-06-03T10:39:30.124Z
Finished: 2026-06-03T10:40:08.687Z

## Summary
- pagesVisited: 7
- linksChecked: 9
- buttonsChecked: 10
- screenshots: 11
- loginOk: true
- securityFindings: 0
- brokenLinks: 0
- deadButtons: 7
- brokenGraphics: 0
- consoleWarningsOrErrors: 93
- failedResponses: 16
- pageErrors: 1

## Login
- ok: true
- finalUrl: http://localhost:10000/dashboard
- credentialsInUrl: false

## Broken Links

## Buttons With No Observed Effect Or Errors
- missing-on-reload: "Abmelden" on http://localhost:10000/account
- missing-on-reload: "Änderungen speichern" on http://localhost:10000/account
- missing-on-reload: "Bestätigung senden" on http://localhost:10000/account
- missing-on-reload: "Toggle" on http://localhost:10000/account
- missing-on-reload: "Toggle" on http://localhost:10000/account
- missing-on-reload: "Toggle" on http://localhost:10000/account
- missing-on-reload: "Passwort aktualisieren" on http://localhost:10000/account

## Security Findings

## Broken Graphics

## Console / Page Errors
- warning: %ca11y%c Document should have one main landmark
  https://dequeuniversity.com/rules/axe/4.11/landmark-one-main?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  (http://localhost:10000/login)
- warning: %ca11y%c All page content should be contained by landmarks
  https://dequeuniversity.com/rules/axe/4.11/region?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  <span class="text-sm font-bold tracking-tight text-foreground"> Search Console </span> <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">Willkommen zurück</h1> <p class="text-sm text-muted-foreground leading-relaxed mb-6">Melde dich an, um fortzufahren.</p> <div role="group" data-slot="field" class="group/field flex w-full gap-3 data-[invalid=true]:text-destructive flex-col [&>*]:w-full [&>.sr-only]:w-auto" data-invalid="false"> <div class="flex items-center justify-between"> <input type="password" data-slot="input" id="login-password" autocomplete="current-password" aria-invalid="false" placeholder="Dein Passwort" name="password" class="file:text-foreground..."> <p class="mt-5 text-center text-[13px] text-muted-foreground">Bereits ein Konto? <a href="/register" class="text-foreground font-medium hover:text-primary transition-colors ml-1">Konto erstellen → </a></p> (http://localhost:10000/login)
- warning: %chints:htmlValidate:warn%c [html-validate] element-permitted-content at inline:290:17 - <button> element is not permitted as a descendant of <a> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/dashboard)
- warning: %chints:htmlValidate:warn%c [html-validate] element-permitted-content at inline:290:17 - <button> element is not permitted as a descendant of <a> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/dashboard)
- warning: %chints:htmlValidate:warn%c [html-validate] element-permitted-content at inline:290:17 - <button> element is not permitted as a descendant of <a> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/dashboard)
- warning: %chints:htmlValidate:warn%c [html-validate] element-permitted-content at inline:298:17 - <button> element is not permitted as a descendant of <a> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:425:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:497:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:572:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/account)
- warning: %chints:htmlValidate:warn%c [html-validate] element-permitted-content at inline:290:17 - <button> element is not permitted as a descendant of <a> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/dashboard)
- warning: %chints:htmlValidate:warn%c [html-validate] element-permitted-content at inline:298:17 - <button> element is not permitted as a descendant of <a> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:425:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:497:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:572:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/account)
- warning: %cssr:warn%c [Vue Router warn]: No match found for location with path "/api/gsc/oauth-start?projectCuid=ixl917hwg11o0ap0a1ga3770" 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      
  at warn$1 (node_modules/.pnpm/vue-router@5.0.7_@vue+compiler-sfc@3.5.34_pinia@3.0.4_typescript@6.0.3_vue@3.5.34_typescript@_ogipctt7iz4qtkjqohvj2h6gli/node_modules/vue-router/dist/devtools-BuSwVM2w.js)
  at Object.resolve (node_modules/.pnpm/vue-router@5.0.7_@vue+compiler-sfc@3.5.34_pinia@3.0.4_typescript@6.0.3_vue@3.5.34_typescript@_ogipctt7iz4qtkjqohvj2h6gli/node_modules/vue-router/dist/vue-router.js)
  at ComputedRefImpl.fn (node_modules/.pnpm/vue-router@5.0.7_@vue+compiler-sfc@3.5.34_pinia@3.0.4_typescript@6.0.3_vue@3.5.34_typescript@_ogipctt7iz4qtkjqohvj2h6gli/node_modules/vue-router/dist/vue-router.js)
 (http://localhost:10000/project/ixl917hwg11o0ap0a1ga3770)
- warning: %chints:htmlValidate:warn%c [html-validate] element-permitted-content at inline:289:17 - <button> element is not permitted as a descendant of <a> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/project/ixl917hwg11o0ap0a1ga3770)
- warning: %chints:htmlValidate:warn%c [html-validate] no-unknown-elements at inline:497:23 - Unknown element <NuxtLink> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/project/ixl917hwg11o0ap0a1ga3770)
- warning: %chints:htmlValidate:warn%c [html-validate] element-name at inline:497:24 - <NuxtLink> is not a valid element name 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/project/ixl917hwg11o0ap0a1ga3770)
- warning: %chints:htmlValidate:warn%c [html-validate] no-unknown-elements at inline:501:16 - Unknown element <NuxtLink> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/project/ixl917hwg11o0ap0a1ga3770)
- warning: %chints:htmlValidate:warn%c [html-validate] element-name at inline:501:17 - <NuxtLink> is not a valid element name 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/project/ixl917hwg11o0ap0a1ga3770)
- warning: %chints:htmlValidate:warn%c [html-validate] no-unknown-elements at inline:505:16 - Unknown element <NuxtLink> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/project/ixl917hwg11o0ap0a1ga3770)
- warning: %chints:htmlValidate:warn%c [html-validate] element-name at inline:505:17 - <NuxtLink> is not a valid element name 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/project/ixl917hwg11o0ap0a1ga3770)
- warning: [Vue Router warn]: No match found for location with path "/api/gsc/oauth-start?projectCuid=ixl917hwg11o0ap0a1ga3770" (http://localhost:10000/project/ixl917hwg11o0ap0a1ga3770)
- warning: [Vue Router warn]: No match found for location with path "/api/gsc/oauth-start?projectCuid=ixl917hwg11o0ap0a1ga3770" (http://localhost:10000/project/ixl917hwg11o0ap0a1ga3770)
- warning: %chints:htmlValidate:warn%c [html-validate] element-permitted-content at inline:290:17 - <button> element is not permitted as a descendant of <a> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/dashboard)
- warning: %chints:htmlValidate:warn%c [html-validate] element-permitted-content at inline:290:17 - <button> element is not permitted as a descendant of <a> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/dashboard)
- warning: %chints:hydration:warn%c [hydration] Component Input at /Users/christian/www/rankheld/rankheld-aio/app/components/ui/input/Input.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/dashboard)
- warning: %chints:hydration:warn%c [hydration] Component Input at /Users/christian/www/rankheld/rankheld-aio/app/components/ui/input/Input.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/dashboard)
- warning: %chints:hydration:warn%c [hydration] Component Button at /Users/christian/www/rankheld/rankheld-aio/app/components/ui/button/Button.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/dashboard)
- warning: %chints:htmlValidate:warn%c [html-validate] element-permitted-content at inline:298:17 - <button> element is not permitted as a descendant of <a> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:425:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:497:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:572:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/account)
- warning: %chints:htmlValidate:warn%c [html-validate] element-permitted-content at inline:290:17 - <button> element is not permitted as a descendant of <a> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/dashboard)
- warning: %chints:htmlValidate:warn%c [html-validate] element-permitted-content at inline:298:17 - <button> element is not permitted as a descendant of <a> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:425:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:497:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:572:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/account)
- warning: %chints:htmlValidate:warn%c [html-validate] element-permitted-content at inline:290:17 - <button> element is not permitted as a descendant of <a> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/dashboard)
- warning: %chints:htmlValidate:warn%c [html-validate] element-permitted-content at inline:298:17 - <button> element is not permitted as a descendant of <a> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:425:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:497:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:572:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/account)
- warning: %chints:htmlValidate:warn%c [html-validate] element-permitted-content at inline:298:17 - <button> element is not permitted as a descendant of <a> 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:425:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:497:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/account)
- warning: %chints:htmlValidate:warn%c [html-validate] heading-level at inline:572:20 - Multiple <h1> are not allowed 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/account)
- error: Failed to load resource: the server responded with a status of 429 (Too Many Requests) (http://localhost:10000/account)
- warning: [Vue warn]: Hydration node mismatch:
- rendered on server: JSHandle@node  
- expected on client: Symbol(v-fgt) 
  at <Auth ref=Ref< undefined > > 
  at <AsyncComponentWrapper ref=Ref< undefined > > 
  at <LayoutLoader key="auth" layoutProps= {ref: RefImpl} name="auth" > 
  at <NuxtLayoutProvider layoutProps= {ref: RefImpl} key="auth" name="auth"  ... > 
  at <NuxtLayout > 
  at <Body > 
  at <Html lang="de-DE" dir="ltr" > 
  at <App key=4 > 
  at <NuxtRoot> (http://localhost:10000/login?redirect=/account)
- error: Hydration completed but contains mismatches. (http://localhost:10000/login?redirect=/account)
- warning: [Vue warn]: Hydration children mismatch on JSHandle@node 
Server rendered element contains more child nodes than client vdom. 
  at <Auth ref=Ref< undefined > > 
  at <AsyncComponentWrapper ref=Ref< undefined > > 
  at <LayoutLoader key="auth" layoutProps= {ref: RefImpl} name="auth" > 
  at <NuxtLayoutProvider layoutProps= {ref: RefImpl} key="auth" name="auth"  ... > 
  at <NuxtLayout > 
  at <Body > 
  at <Html lang="de-DE" dir="ltr" > 
  at <App key=4 > 
  at <NuxtRoot> (http://localhost:10000/login?redirect=/account)
- warning: [Vue warn]: Hydration class mismatch on JSHandle@node 
  - rendered on server: class="min-h-screen grid"
  - expected on client: class="min-h-dvh flex flex-col items-center justify-center px-6 bg-background"
  Note: this mismatch is check-only. The DOM will not be rectified in production due to performance overhead.
  You should fix the source of the mismatch. 
  at <Auth ref=Ref< undefined > > 
  at <AsyncComponentWrapper ref=Ref< undefined > > 
  at <LayoutLoader key="auth" layoutProps= {ref: RefImpl} name="auth" > 
  at <NuxtLayoutProvider layoutProps= {ref: RefImpl} key="auth" name="auth"  ... > 
  at <NuxtLayout > 
  at <Body > 
  at <Html lang="de-DE" dir="ltr" > 
  at <App key=4 > 
  at <NuxtRoot> (http://localhost:10000/login?redirect=/account)
- warning: %chints:hydration:warn%c [hydration] Component undefined at /Users/christian/www/rankheld/rankheld-aio/app/layouts/auth.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/login?redirect=/account)
- warning: %chints:hydration:warn%c [hydration] Component Label at /Users/christian/www/rankheld/rankheld-aio/app/components/ui/label/Label.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/login?redirect=/account)
- warning: %chints:hydration:warn%c [hydration] Component FieldLabel at /Users/christian/www/rankheld/rankheld-aio/app/components/ui/field/FieldLabel.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/login?redirect=/account)
- warning: %chints:hydration:warn%c [hydration] Component Input at /Users/christian/www/rankheld/rankheld-aio/app/components/ui/input/Input.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/login?redirect=/account)
- warning: %chints:hydration:warn%c [hydration] Component Field at /Users/christian/www/rankheld/rankheld-aio/app/components/ui/field/Field.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/login?redirect=/account)
- warning: %chints:hydration:warn%c [hydration] Component Label at /Users/christian/www/rankheld/rankheld-aio/app/components/ui/label/Label.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/login?redirect=/account)
- warning: %chints:hydration:warn%c [hydration] Component FieldLabel at /Users/christian/www/rankheld/rankheld-aio/app/components/ui/field/FieldLabel.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/login?redirect=/account)
- warning: %chints:hydration:warn%c [hydration] Component Button at /Users/christian/www/rankheld/rankheld-aio/app/components/ui/button/Button.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/login?redirect=/account)
- warning: %chints:hydration:warn%c [hydration] Component Input at /Users/christian/www/rankheld/rankheld-aio/app/components/ui/input/Input.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/login?redirect=/account)
- warning: %chints:hydration:warn%c [hydration] Component Field at /Users/christian/www/rankheld/rankheld-aio/app/components/ui/field/Field.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/login?redirect=/account)
- warning: %chints:hydration:warn%c [hydration] Component Button at /Users/christian/www/rankheld/rankheld-aio/app/components/ui/button/Button.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/login?redirect=/account)
- warning: %chints:hydration:warn%c [hydration] Component login at /Users/christian/www/rankheld/rankheld-aio/app/pages/login.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:10000/login?redirect=/account)
- error: Failed to load resource: the server responded with a status of 429 (Too Many Requests) (http://localhost:10000/login?redirect=/account)
- error: Failed to load resource: the server responded with a status of 400 (Invalid payload) (http://localhost:10000/login?redirect=/account)
- warning: %ca11y%c Document should have one main landmark
  https://dequeuniversity.com/rules/axe/4.11/landmark-one-main?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  (http://localhost:10000/login?redirect=/account)
- warning: %ca11y%c All page content should be contained by landmarks
  https://dequeuniversity.com/rules/axe/4.11/region?application=axeAPI
 color: white; border-radius: 3px; padding: 2px 3px; font-size: 0.8em; background: #FFB300;  <span class="text-sm font-bold tracking-tight text-foreground"> Search Console </span> <h1 class="text-[22px] font-bold tracking-tight text-foreground mb-1.5">Willkommen zurück</h1> <p class="text-sm text-muted-foreground leading-relaxed mb-6">Melde dich an, um fortzufahren.</p> <div role="group" data-slot="field" class="group/field flex w-full gap-3 data-[invalid=true]:text-destructive flex-col [&>*]:w-full [&>.sr-only]:w-auto" data-invalid="false"> <div class="flex items-center justify-between"> <input type="password" data-slot="input" id="login-password" autocomplete="current-password" aria-invalid="false" placeholder="Dein Passwort" name="password" class="file:text-foreground..."> <p class="mt-5 text-center text-[13px] text-muted-foreground">Bereits ein Konto? <a href="/register" class="text-foreground font-medium hover:text-primary transition-colors ml-1">Konto erstellen → </a></p> (http://localhost:10000/login?redirect=/account)
- error: Failed to load resource: the server responded with a status of 429 (Too Many Requests) (http://localhost:10000/login?redirect=/account)
- error: Failed to load resource: the server responded with a status of 429 (Too Many Requests) (http://localhost:10000/account)
- warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing. (http://localhost:10000/account)
- error: Failed to load resource: the server responded with a status of 429 (Too Many Requests) (http://localhost:10000/account)
- warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing. (http://localhost:10000/account)
- error: Failed to load resource: the server responded with a status of 429 (Too Many Requests) (http://localhost:10000/account)
- warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing. (http://localhost:10000/account)
- error: Failed to load resource: the server responded with a status of 429 (Too Many Requests) (http://localhost:10000/account)
- warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing. (http://localhost:10000/account)
- error: Failed to load resource: the server responded with a status of 429 (Too Many Requests) (http://localhost:10000/account)
- warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing. (http://localhost:10000/account)
- error: Failed to load resource: the server responded with a status of 429 (Too Many Requests) (http://localhost:10000/account)
- warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing. (http://localhost:10000/account)
- error: Failed to load resource: the server responded with a status of 429 (Too Many Requests) (http://localhost:10000/account)
- warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing. (http://localhost:10000/account)
- error: Failed to load resource: the server responded with a status of 429 (Too Many Requests) (http://localhost:10000/admin)
- warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing. (http://localhost:10000/admin)
- error: Failed to load resource: the server responded with a status of 429 (Too Many Requests) (http://localhost:10000/login)
- warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing. (http://localhost:10000/login)
- error: Failed to load resource: the server responded with a status of 429 (Too Many Requests) (http://localhost:10000/register)
- warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing. (http://localhost:10000/register)
- error: Failed to load resource: the server responded with a status of 429 (Too Many Requests) (http://localhost:10000/forgot-password)
- warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing. (http://localhost:10000/forgot-password)
- error: Failed to load resource: the server responded with a status of 429 (Too Many Requests) (http://localhost:10000/project/ixl917hwg11o0ap0a1ga3770)
- warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing. (http://localhost:10000/project/ixl917hwg11o0ap0a1ga3770)
- pageerror: [POST] "http://localhost:10000/__nuxt_hints/hydration": 400 Invalid payload (http://localhost:10000/login?redirect=/account)

## Failed Responses
- 429: http://localhost:10000/api/auth/get-session (button:50mm freunde)
- 429: http://localhost:10000/api/auth/get-session (button:50mm freunde)
- 400: http://localhost:10000/__nuxt_hints/hydration (button:50mm freunde)
- 429: http://localhost:10000/api/_nuxt_icon/lucide.json?icons=eye-closed (button:50mm freunde)
- 429: http://localhost:10000/account (button:Abmelden)
- 429: http://localhost:10000/account (button:Änderungen speichern)
- 429: http://localhost:10000/account (button:Bestätigung senden)
- 429: http://localhost:10000/account (button:Toggle)
- 429: http://localhost:10000/account (button:Toggle)
- 429: http://localhost:10000/account (button:Toggle)
- 429: http://localhost:10000/account (button:Passwort aktualisieren)
- 429: http://localhost:10000/admin (/admin)
- 429: http://localhost:10000/login (/login)
- 429: http://localhost:10000/register (/register)
- 429: http://localhost:10000/forgot-password (/forgot-password)
- 429: http://localhost:10000/project/ixl917hwg11o0ap0a1ga3770 (/project/ixl917hwg11o0ap0a1ga3770)

## Screenshots
- screenshots/audit-2026-06-03T10-39-30/00-after-login.png
- screenshots/audit-2026-06-03T10-39-30/01--dashboard.png
- screenshots/audit-2026-06-03T10-39-30/button-50mm-freunde-1.png
- screenshots/audit-2026-06-03T10-39-30/button-Property-hinzuf-gen-2.png
- screenshots/audit-2026-06-03T10-39-30/02--account.png
- screenshots/audit-2026-06-03T10-39-30/button-50mm-freunde-3.png
- screenshots/audit-2026-06-03T10-39-30/03--admin.png
- screenshots/audit-2026-06-03T10-39-30/04--login.png
- screenshots/audit-2026-06-03T10-39-30/05--register.png
- screenshots/audit-2026-06-03T10-39-30/06--forgot-password.png
- screenshots/audit-2026-06-03T10-39-30/07--project-ixl917hwg11o0ap0a1ga3770.png

## Skipped

