# 0013: A visitor assistant that only repeats published facts

**Status:** proposed, 29 December 2026. Switched off everywhere (`ASSISTANT=off`). No language model is connected: the only wording providers are `none` and `echo`.

## Why this is an exception

[The architecture](../architecture.md) says no public chat or AI. Visitors still ask the same short questions: when is the next prayer, is there Jumu'ah, is food being given out, how do I get in. This page answers those from what the mosque has already published, and nothing else. It changes no rule the platform already keeps.

## What it does

The page follows the seven steps of the Mizan Mind framework, written in this repository from its description. No code was copied.

| Step          | Here                                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------ |
| Aim           | One mosque, one short question, read only                                                              |
| Understand    | `understand()` in `packages/domain/src/assistant.ts` matches words in English, Arabic, Urdu and Bangla |
| Verify        | The facts come from the same public reads as the website, with the same freshness rules                |
| Weigh         | A religious ruling or an emergency is never answered. It is handed to people                           |
| Decide        | The service chooses the facts. A wording provider may only reword them                                 |
| Act           | Nothing is written, booked or sent                                                                     |
| Tell & review | Every answer shows its facts, the time they were checked, and a link to the full page                  |

## Limits

- **The question stays here.** It is never logged, stored or sent to a wording provider. The provider gets the topic, the language and the facts.
- **Wording is checked.** `wordingHolds()` throws away any text with a number that is not in the facts, a link, an email address or hidden characters. If it fails or takes over 3 seconds, the facts are shown as they are.
- **Rulings and danger go to people.** A question about a ruling, zakat or fasting gets the mosque's phone number. Danger gets the emergency numbers from the help page.
- **No guessed times.** A day that is not approved, or a clock that cannot be trusted, gives "nothing published".
- **Answers are not cached.** `cache-control: no-store`, and 120 requests a minute for each address.

## Before a real model is connected

1. A named person who runs it, and a provider that keeps no prompt.
2. A per-mosque switch, approved by two people, like the giving service.
3. A test set of questions in all four languages, reviewed by a person who reads each one.
