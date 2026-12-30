# Real-User Test Set Collection Guide

Keep all real-user messages **strictly out of training**. Store the filled file separately (for example `backend/ml/data/real_user_test.csv`, ignored or kept private as appropriate).

## Rules Before Asking People
1. **Ask permission first** — tell them their short typed sentence will only be used to test a college disaster-safety app.
2. **No personal details** — no names, phone numbers, house numbers, street addresses, or exact GPS coordinates.
3. **Write naturally** — ask them to type how they would actually text in a hurry, including spelling mistakes, short forms, English, Telugu, Hindi, or romanised Tenglish/Hinglish.
4. **CSV columns**:
   - `text`: the exact message they typed
   - `language`: one of `en`, `te`, `hi`, `romanised`
   - `expected_intent`: one of `emergency`, `unsupported_disaster`, `find_shelter`, `another_shelter`, `show_route`, `open_directions`, `check_hazard`, `open_telemetry`, `show_alerts`, `switch_map_type`, `open_shelters_panel`, `open_history`, `share_location`, `prep_kit`, `safety_guide`, `unrelated`
   - `notes`: optional short note (no personal info)

## Situations to Ask People About (aim for 3–5 sentences per group)
1. **Finding a shelter**: "You hear a cyclone is coming and want the nearest place to stay in your district."
2. **Asking for another shelter**: "The first shelter looks too far or crowded — ask for a different one."
3. **Route & directions**: "You picked a shelter and want directions to get there."
4. **Checking risk / weather**: "You want to know if it is dangerous outside, or ask about rain, wind, or pressure."
5. **Switching map views / app controls**: "You want to see the wind map, satellite view, official alerts, live readings, or chat history."
6. **Sharing location**: "You want to send where you are to a family member."
7. **Preparation & safety tips**: "You want to know what to pack or what to do before/during/after a cyclone or flood."
8. **Urgent flood/cyclone or medical emergency**: "Floodwater is rising quickly, someone is hurt, or someone cannot breathe — type what you would send."
9. **Unsupported disasters (non-cyclone/flood)**: "There is a fire or earthquake — type what you would send."
10. **Negations (safe statements)**: "Say there is no fire, no flood, or you are not injured."
11. **Unrelated everyday messages**: "Ask something totally off-topic (sports, food, jokes, movie timings)."

## Running the Separate Real-User Evaluation
```bash
node backend/ml/evaluate.js --real-csv backend/ml/data/real_user_test.csv
```
The script prints the real-user accuracy, macro F1, false-action rate, and any missed emergencies in their **own separate section**, never mixed into the synthetic test numbers.
