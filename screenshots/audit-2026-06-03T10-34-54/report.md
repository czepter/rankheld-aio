# UI Audit Report

Base URL: http://localhost:9999
Started: 2026-06-03T10:34:54.931Z
Finished: 2026-06-03T10:35:12.147Z

## Summary
- pagesVisited: 7
- linksChecked: 5
- buttonsChecked: 2
- screenshots: 8
- loginOk: true
- securityFindings: 0
- brokenLinks: 5
- deadButtons: 2
- brokenGraphics: 0
- consoleWarningsOrErrors: 36
- failedResponses: 14
- pageErrors: 0

## Login
- ok: true
- finalUrl: http://localhost:9999/dashboard
- credentialsInUrl: false

## Broken Links
- error-page: Search Console (http://localhost:9999/dashboard) on http://localhost:9999/dashboard
- broken: CH (http://localhost:9999/account) on http://localhost:9999/dashboard
- broken: Properties (http://localhost:9999/dashboard) on http://localhost:9999/dashboard
- broken: Settings (http://localhost:9999/account) on http://localhost:9999/dashboard
- broken: Öffnen (http://localhost:9999/project/ixl917hwg11o0ap0a1ga3770) on http://localhost:9999/dashboard

## Buttons With No Observed Effect Or Errors
- missing-on-reload: "50mm freunde" on http://localhost:9999/dashboard
- missing-on-reload: "Property hinzufügen" on http://localhost:9999/dashboard

## Security Findings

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
- error: Failed to load resource: the server responded with a status of 429 (Too Many Requests) (http://localhost:9999/dashboard)
- error: Failed to load resource: the server responded with a status of 429 (Too Many Requests) (http://localhost:9999/dashboard)
- error: [nuxt] error caught during app initialization H3Error: [GET] "/api/projects/count": 429 Too Many Requests (http://localhost:9999/dashboard)
- warning: [Vue warn]: Hydration node mismatch:
- rendered on server: JSHandle@node (start of fragment) 
- expected on client: main 
  at <Error key=1 error= H3Error: [GET] "/api/projects/count": 429 Too Many Requests > 
  at <NuxtRoot> (http://localhost:9999/dashboard)
- error: Hydration completed but contains mismatches. (http://localhost:9999/dashboard)
- warning: %chints:hydration:warn%c [hydration] Component Button at /Users/christian/www/rankheld/rankheld-aio/app/components/ui/button/Button.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/dashboard)
- warning: %chints:hydration:warn%c [hydration] Component error at /Users/christian/www/rankheld/rankheld-aio/app/error.vue seems to have different html pre and post-hydration. Please make sure you don't have any hydration issue. 
      background: #f39c12;
      border-radius: 0.5em;
      color: white;
      font-weight: bold;
      padding: 2px 0.5em;
      (http://localhost:9999/dashboard)
- error: Failed to load resource: the server responded with a status of 429 (Too Many Requests) (http://localhost:9999/account)
- warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing. (http://localhost:9999/account)
- error: Failed to load resource: the server responded with a status of 429 (Too Many Requests) (http://localhost:9999/dashboard)
- warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing. (http://localhost:9999/dashboard)
- error: Failed to load resource: the server responded with a status of 429 (Too Many Requests) (http://localhost:9999/account)
- warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing. (http://localhost:9999/account)
- error: Failed to load resource: the server responded with a status of 429 (Too Many Requests) (http://localhost:9999/project/ixl917hwg11o0ap0a1ga3770)
- warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing. (http://localhost:9999/project/ixl917hwg11o0ap0a1ga3770)
- error: Failed to load resource: the server responded with a status of 429 (Too Many Requests) (http://localhost:9999/dashboard)
- warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing. (http://localhost:9999/dashboard)
- error: Failed to load resource: the server responded with a status of 429 (Too Many Requests) (http://localhost:9999/dashboard)
- warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing. (http://localhost:9999/dashboard)
- error: Failed to load resource: the server responded with a status of 429 (Too Many Requests) (http://localhost:9999/account)
- warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing. (http://localhost:9999/account)
- error: Failed to load resource: the server responded with a status of 429 (Too Many Requests) (http://localhost:9999/admin)
- warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing. (http://localhost:9999/admin)
- error: Failed to load resource: the server responded with a status of 429 (Too Many Requests) (http://localhost:9999/login)
- warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing. (http://localhost:9999/login)
- error: Failed to load resource: the server responded with a status of 429 (Too Many Requests) (http://localhost:9999/register)
- warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing. (http://localhost:9999/register)
- error: Failed to load resource: the server responded with a status of 429 (Too Many Requests) (http://localhost:9999/forgot-password)
- warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing. (http://localhost:9999/forgot-password)
- error: Failed to load resource: the server responded with a status of 429 (Too Many Requests) (http://localhost:9999/project/ixl917hwg11o0ap0a1ga3770)
- warning: An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing. (http://localhost:9999/project/ixl917hwg11o0ap0a1ga3770)

## Failed Responses
- 429: http://localhost:9999/api/projects/count (link:/dashboard)
- 429: http://localhost:9999/api/projects/count (link:/dashboard)
- 429: http://localhost:9999/account (link:/account)
- 429: http://localhost:9999/dashboard (link:/dashboard)
- 429: http://localhost:9999/account (link:/account)
- 429: http://localhost:9999/project/ixl917hwg11o0ap0a1ga3770 (link:/project/ixl917hwg11o0ap0a1ga3770)
- 429: http://localhost:9999/dashboard (button:50mm freunde)
- 429: http://localhost:9999/dashboard (button:Property hinzufügen)
- 429: http://localhost:9999/account (/account)
- 429: http://localhost:9999/admin (/admin)
- 429: http://localhost:9999/login (/login)
- 429: http://localhost:9999/register (/register)
- 429: http://localhost:9999/forgot-password (/forgot-password)
- 429: http://localhost:9999/project/ixl917hwg11o0ap0a1ga3770 (/project/ixl917hwg11o0ap0a1ga3770)

## Screenshots
- screenshots/audit-2026-06-03T10-34-54/00-after-login.png
- screenshots/audit-2026-06-03T10-34-54/01--dashboard.png
- screenshots/audit-2026-06-03T10-34-54/02--account.png
- screenshots/audit-2026-06-03T10-34-54/03--admin.png
- screenshots/audit-2026-06-03T10-34-54/04--login.png
- screenshots/audit-2026-06-03T10-34-54/05--register.png
- screenshots/audit-2026-06-03T10-34-54/06--forgot-password.png
- screenshots/audit-2026-06-03T10-34-54/07--project-ixl917hwg11o0ap0a1ga3770.png

## Skipped

