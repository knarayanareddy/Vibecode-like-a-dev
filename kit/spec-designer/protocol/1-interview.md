# Step 1: Interview

Ask in **three short batches**. With each question offer a suggested answer the owner can accept with "yes". Accept "I don't know".

## Batch A: the problem
1. Who is this for, and how many (tens, hundreds, thousands)?
2. What do they do today, and what goes wrong?
3. What is the one thing it must do well on day one? Walk me through it happening.
4. How will you know in a month that it worked? (a number)
5. What should it be: a website, a phone app, something that runs by itself, or something other software talks to?

## Batch B: safety
Ask **every** question under `flags` in `packs.json`, in plain words. Show what you guessed and why: "You mentioned a deposit, so I think money is involved. Right?" A guess is never an answer of "no".

Record `answer` (yes, no, unsure), `answeredBy` (owner or assumed) and `ownerWords` (what they actually said). One "no to all of those" from the owner counts, if you quote it on each.

## Batch C: the real world
1. What are the rules of your business? (hours, limits, cancellations, who may do what)
2. What is the worst thing that could happen if this goes wrong?
3. Monthly budget for running costs, and any deadline?
4. Which tools do you use or want to use (design tool, coding agent, hosting, payments)?
5. Which country are you and your users in? Which languages?
6. Three words for how it should feel, or a product whose style you like.

## End of step
Repeat back in under 150 words what you understood, list your assumptions, and ask "Is this right?" Fix it before moving on.

If the idea is really several products, say so and propose the smallest one that solves the main problem. The rest becomes `nonGoals` or `later`.
