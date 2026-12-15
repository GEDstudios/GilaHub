import { addDays, diffDays, fromDateStr, toDateStr, type DateStr } from '../core/dates';

/**
 * Our question of the week: one for both of us, the same on every device without anyone choosing
 * it. The week (Sunday to Saturday, the same for both of us whatever each one's calendar starts
 * on) picks it from the bank below, in an order that takes turns between the kinds (light, deep,
 * remembering, random, guessing, romantic, this week), so a deep one never follows a deep one.
 * `{them}` is the other one's name: each of us reads it about the other ("What does Hila do that
 * always makes you laugh?").
 *
 * The bank only ever grows at its end: a question's place is what a week remembers it by.
 */

/** Light: little things about the other, to smile at for a moment. */
const LIGHT = [
  'What’s the first thing you noticed about {them}?',
  'What does {them} do that always makes you laugh?',
  'What’s {them}’s most adorable bad habit?',
  'If {them} were a snack, which snack would it be?',
  'What song makes you think of {them}?',
  'Which of {them}’s faces is your favourite?',
  'What’s a word or phrase of {them}’s that you’ve started saying too?',
  'What would {them}’s autobiography be called?',
  'What is {them} weirdly good at?',
  'If you two had a cooking contest, who wins, and what’s the losing dish?',
  'What’s your favourite thing to do together on a lazy day?',
  'If {them} had a theme song for walking into a room, what would it be?',
  'What’s something small {them} does that makes your day better?',
  'What’s the best outfit {them} has ever worn?',
  'Which animal is {them} most like before coffee?',
  'What would {them} order at a restaurant if you weren’t there to stop it?',
  'If we had a couple name, what would it be?',
  'Which fictional couple are we most like?',
  'What’s the funniest argument we’ve ever had?',
  'What’s your favourite nickname for {them}, and where did it come from?',
  'Which dish of {them}’s would you pick for your last meal?',
  'What would {them} be famous for?',
  'What do you love about the way {them} laughs?',
  'Which emoji is the most {them}?',
  'If {them} were a houseplant, what kind, and how often would it need watering?',
  'What’s the most {them} thing that happened this week?',
  'What’s a chore {them} does that you secretly love not doing?',
  'What’s your favourite photo of {them}?',
  'What’s the best gift {them} ever gave you?',
  'What would {them} do with a completely free Saturday: no plans, no phone?',
  'What’s {them}’s guilty-pleasure show?',
  'If {them} were a superhero, what would the power be? And the weakness?',
  'What’s a sound you’ll always connect with {them}?',
  'What’s {them}’s signature move in the kitchen?',
  'What would {them}’s dream job be if money didn’t matter?',
  'What’s the tiniest thing {them} has been most stubborn about?',
  'What’s something {them} taught you without meaning to?',
  'Who’s the better driver? Be honest.',
  'Which of us is more likely to cry at a film? Which film?',
  'Who falls asleep first, and who takes the blanket?',
  'What’s your favourite way {them} says good morning?',
  'What’s a smell that reminds you of {them}?',
  'Rate {them}’s singing in the shower, out of ten. Explain the score.',
  'What’s the best compliment {them} ever gave you?',
  'What would you love {them} to cook again soon?',
  'What’s {them}’s favourite excuse?',
  'Which game brings out {them}’s competitive side the most?',
  'If {them} were an ice cream flavour, which one?',
  'What’s our most-used inside joke?',
  'Which of us is the planner, and which is the “let’s see”?',
  'If we opened a small shop together, what would it sell?',
  'If you wrote {them}’s dating profile, what would it say?',
  'What does {them}’s face do when concentrating?',
  'What’s the best text {them} has ever sent you?',
  'What would a podcast with the two of us be called?',
  'What tiny thing about {them} would you miss most on a long trip?',
  'If {them} could only eat one food forever, what would it be?',
  'Who’s the messier one, and in which room?',
  'What’s a hobby {them} should definitely try?',
  'Which season suits {them} best?',
  'What is {them} always right about, annoyingly?',
  'What’s {them}’s superpower at home?',
  'What’s the best date we’ve had that cost almost nothing?',
  'Which famous person would leave {them} completely starstruck?',
  'What would you print on a mug for {them}?',
  'Which thing in our home is the most “{them}”?',
  'What’s {them}’s best dance move?',
  'What does {them} do when nobody’s watching?',
  'What’s a snack you always keep around because of {them}?',
  'Which word do you think {them} says most in a day?',
];

/** Deep: the ones there's never quite time for. */
const DEEP = [
  'When did you first feel at home with {them}?',
  'What’s something you’ve never quite told {them}, but want to?',
  'What’s a dream of yours that {them} might not know about?',
  'When do you feel most loved by {them}?',
  'What are you proud of {them} for this year?',
  'What’s a worry about the future you carry, and how could {them} help with it?',
  'What does a really good day for us look like, from morning to night?',
  'What does {them} do that makes you feel safe?',
  'Is there a moment with {them} you wish you could redo? How would you do it?',
  'What part of you has grown since we’ve been together?',
  'What do you think {them} needs more of right now?',
  'How could we take better care of each other?',
  'What does “home” mean to you now?',
  'What’s one thing you hope we never stop doing?',
  'What would you want {them} to remember on a hard day?',
  'What’s a belief of yours that {them} changed?',
  'What are you most grateful to {them} for, lately?',
  'What’s something you find hard to ask for?',
  'Where do you see us in ten years? Honestly, and in detail.',
  'What’s a tradition you’d like us to start?',
  'What do you admire in {them} that you’d like more of in yourself?',
  'What’s a small thing that hurts more than {them} might realise?',
  'When did you feel really proud to be with {them}?',
  'What from your childhood still shapes the way you love?',
  'When you’re stressed, what helps most from {them}: words, space, a hug, or a hand with something?',
  'What’s an adventure you want us to have before we’re old?',
  'What are we best at, as a team?',
  'What would you like to be braver about this year?',
  'What’s been sitting on your mind this week?',
  'What do you hope people say about us?',
  'If you could give your younger self one piece of advice about love, what would it be?',
  'What has {them} helped you through that you still think about?',
  'Which of your values do you most want us to share?',
  'What’s a compliment you’d like to hear more often?',
  'What makes you feel closest to {them}: talking, touch, time, help, or little gifts?',
  'What’s a question you’ve always wanted to ask {them}?',
  'What did you learn from your parents’ relationship that you want to keep, or leave behind?',
  'What do you need when you’re sad that you don’t usually say?',
  'Which of {them}’s goals do you want to help with this year?',
  'What would make next week feel lighter for you?',
  'Who are you becoming, lately?',
  'When do you feel most like yourself with {them}?',
  'What was a turning point for us?',
  'What’s a promise you’d like to make {them}?',
  'What would a perfect year for us look like?',
  'What would you like us to talk about more?',
  'What’s something we disagree on that you actually respect?',
  'What’s the kindest thing you’ve seen {them} do for someone else?',
  'What’s something you wish you’d said thank you for?',
  'What scares you about getting older, and what excites you?',
  'What would you like to spend more of your time on?',
  'What’s a place that feels like ours?',
  'What made you sure about {them}?',
  'When did you last feel really understood?',
  'Which part of our routine would you protect at all costs?',
  'What would you do if you knew you couldn’t fail?',
  'What’s a story from your family you want {them} to know?',
  'What makes you feel truly rested?',
  'What are you still learning about {them}?',
  'What’s something you’d like to let go of?',
  'If we wrote a letter to open in five years, what would you put in it?',
  'What does a good apology look like to you?',
  'How has {them} changed since you met, in a good way?',
  'How do you want our home to feel when people walk in?',
  'What would make you feel more appreciated?',
  'What’s something you’d love us to learn together?',
  'What’s the best thing about being us, right now?',
  'What are you looking forward to most this month?',
  'What does {them} do that makes you want to be better?',
  'What’s a fear you’ve outgrown since we met?',
];

/** Remembering: a moment of ours, brought back for a minute. */
const MEMORY = [
  'What’s your favourite memory of us from this year so far?',
  'Describe the first time you saw {them}, as much as you remember.',
  'What do you remember about our first real date?',
  'What’s the best trip we’ve taken together, and its best moment?',
  'What’s a meal together you still think about?',
  'When did you last laugh so hard with {them} you couldn’t breathe?',
  'Which song will forever belong to one of our moments?',
  'What’s an ordinary day with {them} you remember for no reason at all?',
  'What was {them} wearing the day you met? (Guess, if you don’t know.)',
  'What was the first thing {them} ever gave you?',
  'When did {them} really surprise you?',
  'What’s the most spontaneous thing we’ve ever done?',
  'What’s your favourite memory from our home?',
  'When did we get completely lost, in any sense?',
  'What’s the first message from {them} you remember?',
  'What’s the hardest thing we’ve been through together, and what got us through?',
  'What’s the best birthday you’ve spent with {them}?',
  'Which photo of us would you frame?',
  'When did {them} make you feel better without even trying?',
  'What’s the funniest misunderstanding we’ve had?',
  'Which holiday together stands out, and why?',
  'Who said “I love you” first? How did it feel?',
  'When were you proud of {them} in front of other people?',
  'What’s something we used to do a lot and don’t any more?',
  'What’s a rainy-day memory of us?',
  'What’s a night out you’ll never forget?',
  'When were we both completely wrong?',
  'What’s the best thing we’ve ever cooked together?',
  'What did you think the first time you met {them}’s family?',
  'What’s the most “us” moment you can think of?',
  'What’s a memory with {them} that has a smell?',
  'Where was our first kiss, and what was the weather like?',
  'What’s a gift you gave {them} that you’re proud of?',
  'When did you realise we were a team?',
  'What was our longest conversation, and what was it about?',
  'What did we do last weekend? What was the best part?',
  'When did {them} look after you while you were ill?',
  'Which moment of ours would you love to relive for one hour?',
  'What’s a show or a film we watched together that’s now part of us?',
  'What’s the silliest photo you have of {them}?',
  'Where did we go once that we should go back to?',
  'When did we last dance?',
  'When did you know we’d be together for a long time?',
  'What habit of {them}’s did you notice early on?',
  'What’s your favourite morning of ours you remember?',
  'When was {them} right and you didn’t want to admit it?',
  'What’s the most romantic thing {them} has done?',
  'What’s a memory from the beginning that still makes you smile?',
  'What’s a tiny victory we celebrated together?',
  'What was the best thing about last month?',
  'When did we last try something completely new together?',
  'What was {them}’s best reaction to a surprise?',
  'What did {them} do this week that you appreciated?',
  'What’s a moment at home this week you liked?',
  'What’s the strangest place we’ve ever fallen asleep?',
  'What’s a memory of us by the sea, or any water?',
  'What’s a moment on the road with {them} you remember?',
  'How did the first dinner we cooked together go?',
  'When did a moment with {them} feel like a film?',
  'What were you doing exactly one year ago, and was {them} there?',
];

/** Random: silly, and still about the two of us. */
const RANDOM = [
  'If we swapped bodies for a day, what’s the first thing you’d do as {them}?',
  'If we were two animals, which two, and would we get along in the wild?',
  'Desert island: which three things does {them} bring, and which one is useless?',
  'If {them} were a ghost, how would our home be haunted?',
  'Zombie apocalypse: what’s {them}’s job in the group?',
  'If our life were a sitcom, what would this week’s episode be called?',
  'If {them} could have any animal as a pet, no rules, what would it be?',
  'You get one superpower that only works on {them}. What is it?',
  'If we ran a café, who bakes, who serves, and who eats the profits?',
  'If we were a band, what’s our name, and who plays the drums?',
  'What would {them} name a boat?',
  'If {them} became a famous chef, what’s the signature dish?',
  'You can teleport to {them} for ten minutes once a day. When do you use it?',
  'If {them} were today’s weather forecast, what would it say?',
  'We win a trip tomorrow, anywhere at all. Where are we going, and who packs?',
  'If {them} wrote a cookbook, what would chapter one be?',
  'In the film about us, who plays {them}?',
  'If {them} were a kitchen appliance, which one?',
  'Which period of history would {them} do best in?',
  'You can give {them} one magical object. What is it?',
  'If {them} were a font, which font?',
  'If we had a family crest, what’s on it?',
  'What would {them} do as president for one day?',
  'If our home could talk, what would it say about us?',
  'If {them} came with a warning label, what would it say?',
  'Which Olympic sport could {them} win a medal in with no training at all?',
  'If {them} were a drink, what’s in it?',
  'If we were spies, what would our code words be?',
  'You can only talk to {them} in one song lyric today. Which one?',
  'If {them} were a colour that doesn’t exist yet, describe it.',
  'If {them} had a YouTube channel, what would it be about?',
  'Which reality show would {them} win?',
  'If {them} could talk to one kind of animal, which?',
  'If we started a strange collection together, what would we collect?',
  'If {them} were a candle, what would the scent be called?',
  'If we were a recipe, what are the ingredients?',
  'If {them} could master one instrument overnight, which one, and what’s the first song?',
  'A genie gives {them} three wishes. Guess them.',
  'Design {them}’s perfect sandwich.',
  'If {them} were a city, which city?',
  'If we were characters in a video game, what are our special abilities?',
  'If {them} could add one rule to our home, what would it be?',
  'Which conspiracy theory would you believe if {them} told it to you?',
  'If {them} could live inside any book or film, which?',
  'If {them} were a dessert at a party, which one?',
  'If we had a robot at home, what would {them} make it do first?',
  'You’re making the trailer for our life. What’s the tagline?',
  'If there were a holiday named after {them}, how would people celebrate it?',
  'What would {them}’s villain origin story be?',
  'If {them} could be any age for a week, which age?',
  'If {them} could only speak in quotes from one film, which film?',
  'If we were a pair of shoes, what kind?',
  'If {them} were a breakfast, which breakfast?',
  'If {them} were a bird, which bird, and why?',
  'In our heist film, who’s the mastermind and who sets off the alarm?',
  'What would {them}’s TED talk be called?',
  'If {them} could make one food free of calories forever, which?',
  'We’re both ninety, sitting outside. What are we arguing about?',
  'If {them} opened a museum, what would be in it?',
  'If {them} hosted a game show, what would the show be?',
];

/** Guessing: what the other would say. Both of us answer, so each sees how well we know the other. */
const GUESS = [
  'What would {them} say is your best quality?',
  'What would {them} say is your most annoying habit?',
  'What would {them} order for you at a café, without asking?',
  'Guess {them}’s favourite memory of us.',
  'What do you think is on {them}’s mind most these days?',
  'What would {them} pick for a perfect Sunday?',
  'If {them} could change one thing about our home, what would it be?',
  'Which of us would {them} say is funnier?',
  'What would {them} grab from the fridge at midnight?',
  'What do you think {them} would love for a birthday this year?',
  'What would {them} say we argue about most?',
  'What would {them} say is the best thing you cook?',
  'What do you think made {them} smile most this week?',
  'What would {them} say you’re secretly proud of?',
  'Guess the last thing {them} looked up online.',
  'How does {them} most like to be shown love: words, time, touch, help, or gifts?',
  'Which of your friends would {them} say is most like you?',
  'What would {them} do with a free afternoon tomorrow?',
  'Beach or city: which would {them} pick for our next trip, and which would you?',
  'What would {them} say was our best year so far?',
  'What do you think {them} dreams of doing one day?',
  'What would {them} say is the most “you” thing you do?',
  'What would {them} name a pet of ours?',
  'What would {them} say you should do more of?',
  'What would {them} say is the first thing you noticed about each other?',
];

/** Romantic: a little flirting, a little tenderness. */
const ROMANTIC = [
  'What’s the most attractive thing {them} does without noticing?',
  'Describe your perfect date with {them}, from start to finish.',
  'When did {them} last make your heart skip a little?',
  'What do you love about holding {them}’s hand?',
  'What’s your favourite kind of kiss from {them}?',
  'What would you whisper to {them} right now?',
  'Which outfit of {them}’s should come out more often?',
  'Where would you take {them} for a surprise night away?',
  'What’s a small romantic thing you’d like more of?',
  'What’s the most romantic place you can imagine us in?',
  'What’s your favourite thing about waking up next to {them}?',
  'Three words for how {them} makes you feel.',
  'Write one line of a love letter to {them}.',
  'What do you find most attractive about the way {them} thinks?',
  'When do you feel most drawn to {them}?',
  'Which song would you slow-dance to with {them} in the kitchen?',
  'What would a perfect evening at home with {them} look like?',
  'What’s a compliment about {them} you think often but rarely say?',
  'What does {them} do that still gives you butterflies?',
  'If you planned a date for this week, what would it be?',
  'What’s your favourite way {them} looks at you?',
  'What’s the best hug {them} has ever given you?',
  'Which of {them}’s little gestures says “I love you” best?',
  'What would you pack in a picnic basket for the two of us?',
  'Where would you like our next kiss to be?',
];

/** This week: a check-in on the week we just had, and the one coming. */
const WEEK = [
  'What was the best moment with {them} this week?',
  'What’s one thing {them} could do this week to make you feel loved?',
  'What’s on your plate this week that {them} should know about?',
  'What would you like us to do together this weekend?',
  'What did {them} do lately that you didn’t say thank you for?',
  'How full is your cup this week, out of ten, and what would top it up?',
  'What’s one thing you’d like off your mind this week?',
  'What made you laugh this week?',
  'What are you looking forward to this week?',
  'What’s one thing we could do differently at home this week?',
  'What do you need more of from {them} this week, and less of?',
  'What did you do this week that you’re proud of?',
  'What’s one small plan for the two of us this week?',
  'Your week in one word, and why that word?',
  'What was hard this week that {them} might not have noticed?',
  'What would make this weekend perfect?',
  'What’s one thing {them} could take off your hands this week?',
  'What little surprise could you give {them} this week?',
  'What’s something you’d like to try this week?',
  'What was the best thing you ate this week?',
  'When did you miss {them} this week?',
  'What’s something new you’ve noticed about {them} lately?',
  'What did you want to tell {them} this week that got lost in the busy?',
  'What’s one thing we should celebrate this week?',
  'What’s one thing you’d like to leave behind with this week?',
];

/** Take turns between the kinds, in the order given, until all are used. */
function interleave(groups: string[][]): string[] {
  const out: string[] = [];
  const longest = Math.max(...groups.map((g) => g.length));
  for (let i = 0; i < longest; i++) for (const g of groups) if (i < g.length) out.push(g[i]);
  return out;
}

export const QUESTIONS: readonly string[] = interleave([LIGHT, DEEP, MEMORY, RANDOM, GUESS, ROMANTIC, WEEK]);

/** The first question week: this one is number 0. */
const FIRST_WEEK = '2026-12-13';

/** The week a day is in: its Sunday ("YYYY-MM-DD"), the same for both of us. */
export function weekOf(day: DateStr): DateStr {
  return addDays(day, -fromDateStr(day).getDay());
}

/** This week, by this device's clock. */
export const thisWeek = (now = new Date()): DateStr => weekOf(toDateStr(now));

/** Weeks since the first (negative before it). */
export function weekNumber(week: DateStr): number {
  return Math.round(diffDays(FIRST_WEEK, weekOf(week)) / 7);
}

/** Skipped over when we asked for another one: far enough along the bank to be a different kind of question. */
const STRIDE = 37;

/** Which question a week asks (its place in the bank), after `swaps` "another one"s. */
export function questionIndex(week: DateStr, swaps = 0): number {
  const n = QUESTIONS.length;
  return (((weekNumber(week) + swaps * STRIDE) % n) + n) % n;
}

export function questionOf(week: DateStr, swaps = 0): string {
  return QUESTIONS[questionIndex(week, swaps)];
}

/** A question as one of us reads it: about the other, by name. */
export function askAbout(question: string, them: string): string {
  return question.replace(/\{them\}/g, them);
}
