# Anti-cheat batch staging notes

## Database changes
The server creates or adds these automatically on boot in staging and live Turso:
- test_sessions and mock_sessions: correct_count, wrong_count, blank_count, answered_count, problem_timing_json.
- test_sessions: start_ip_hash, submit_ip_hash, scratch_deadline_at, scratch_review_status, scratch_review_note.
- scratch_uploads table and session index.
- settings keys pinned_announcement, solutions_url, hardest_problem_url.
No manual SQL is required before deploy. Back up staging and live databases first anyway. Scratch files are base64 in Turso, each file max 5 MB, total max 12 MB. HEIC is accepted and stored as uploaded, with no server conversion.

## Fifth choices status (Dec 14, 2026)
- February mocks: all 300 problems in data/mock-tests/2027-02 now have 5 choices. Mock files are the catalog source and reload on boot. Correct values, prompts, workings, hints, and topics were preserved; correct positions are exactly 3 each A to E in every 15-problem test.
- Practice samples: all 8 now have 5 choices, with answer letters updated.
- February contest: not yet authored. Live Turso DB prime-time-math is the source of truth and repo contest files are stale, so do not author or load contest choices from repo files and never run reload-from-file. Use scripts/fifth-choices-contest.js: read-only export with hash manifest, author against that export, local rehearsal, staging rehearsal with staging rows only, dry run, then live apply only after Anderson approves. The script updates only options_json and correct_answer in one guarded transaction with an in-database backup table and rollback mode.
- Organizer problem editor now shows 5 option inputs labeled A to E.

## Staging steps
1. Back up staging Turso.
2. Upload all changed files in the commit to a staging branch.
3. Deploy staging and confirm boot logs show database ready.
4. Register or use a staging student, confirm parent email, and test before-window lock copy.
5. For a full start test, temporarily set staging contest_key and system test date only in staging, or insert an in-progress staging session. Never change live dates for testing.
6. Test clear selection, penalty score, per-problem timing, watermark on contest and mock, scratch test upload, submit, persistent banner after sign out and sign in, PNG and HEIC upload, replacement upload, organizer download and approve or reject.
7. Test raffle list with fewer than 3 answered, duplicate parent email, and duplicate IP cases.
8. Publish a test pinned announcement with solutions and hardest problem URLs, verify it appears at the top, then clear it in staging.
9. Check phone layout for portal, question card, watermark, scratch banner, and organizer scratch review.
10. Only after Anderson approves staging, merge and verify live settings, homepage, contest, FAQ, portal, and organizer.
