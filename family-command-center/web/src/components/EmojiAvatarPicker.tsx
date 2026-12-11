import { useState } from 'react';
import { Field } from './ui.js';

export const AVATAR_GROUPS = [
  { name: 'People', avatars: [
    ['🏠', 'Home'], ['🙂', 'Smile'], ['😎', 'Sunglasses'], ['😊', 'Happy'], ['🤓', 'Nerd'], ['🥳', 'Party'],
    ['😀', 'Grin'], ['😁', 'Beaming'], ['😄', 'Joy'], ['😇', 'Angel'], ['😍', 'Heart eyes'], ['🤩', 'Star eyes'], ['🤠', 'Cowboy'], ['🥰', 'Loving'], ['😋', 'Yummy'], ['🤗', 'Hug'], ['😺', 'Smiling cat'], ['😸', 'Grinning cat'], ['😻', 'Heart eyes cat'], ['🥷', 'Ninja'], ['🧛', 'Vampire'], ['🧜', 'Merperson'], ['🧞', 'Genie'], ['🧝', 'Elf'], ['🧑‍🔬', 'Scientist'], ['🧑‍🚒', 'Firefighter'], ['🧑‍🎨', 'Artist'], ['🧑‍🌾', 'Farmer'], ['🧑‍🏫', 'Teacher'], ['🧑‍⚕️', 'Doctor'],
    ['👨', 'Man'], ['👩', 'Woman'], ['🧑', 'Person'], ['👧', 'Girl'], ['👦', 'Boy'], ['👶', 'Baby'],
    ['🧔', 'Beard'], ['👵', 'Grandmother'], ['👴', 'Grandfather'], ['👨‍👩‍👧‍👦', 'Family'],
    ['👩🏽', 'Woman medium skin tone'], ['👨🏿', 'Man dark skin tone'], ['🧑🏻', 'Person light skin tone'],
    ['🧑🏽‍🚀', 'Astronaut'], ['🧑‍🍳', 'Cook'], ['🦸', 'Superhero'], ['🧙', 'Wizard'], ['🧚', 'Fairy'],
  ] },
  { name: 'Animals', avatars: [
    ['🐶', 'Dog'], ['🐱', 'Cat'], ['🐰', 'Rabbit'], ['🦊', 'Fox'], ['🐻', 'Bear'], ['🐼', 'Panda'],
    ['🐨', 'Koala'], ['🐯', 'Tiger'], ['🦁', 'Lion'], ['🐮', 'Cow'], ['🐷', 'Pig'], ['🐸', 'Frog'],
    ['🐵', 'Monkey'], ['🐧', 'Penguin'], ['🦉', 'Owl'], ['🦋', 'Butterfly'], ['🐝', 'Bee'], ['🐢', 'Turtle'],
    ['🦝', 'Raccoon'], ['🦦', 'Otter'], ['🦥', 'Sloth'], ['🦔', 'Hedgehog'], ['🐿️', 'Chipmunk'], ['🦫', 'Beaver'], ['🦌', 'Deer'], ['🫎', 'Moose'], ['🦬', 'Bison'], ['🦙', 'Llama'], ['🦒', 'Giraffe'], ['🦓', 'Zebra'], ['🐘', 'Elephant'], ['🦛', 'Hippopotamus'], ['🦏', 'Rhinoceros'], ['🦘', 'Kangaroo'], ['🐎', 'Horse'], ['🦚', 'Peacock'], ['🦜', 'Parrot'], ['🦩', 'Flamingo'], ['🦢', 'Swan'], ['🦇', 'Bat'], ['🦈', 'Shark'], ['🐳', 'Whale'], ['🦭', 'Seal'], ['🪼', 'Jellyfish'], ['🦀', 'Crab'], ['🐌', 'Snail'], ['🐞', 'Ladybug'], ['🦗', 'Cricket'],
    ['🐬', 'Dolphin'], ['🐙', 'Octopus'], ['🦖', 'Dinosaur'], ['🦄', 'Unicorn'], ['🐉', 'Dragon'], ['🦕', 'Sauropod'],
  ] },
  { name: 'Food', avatars: [
    ['🍎', 'Apple'], ['🍓', 'Strawberry'], ['🍉', 'Watermelon'], ['🍍', 'Pineapple'], ['🥑', 'Avocado'], ['🥕', 'Carrot'],
    ['🍕', 'Pizza'], ['🌮', 'Taco'], ['🍔', 'Burger'], ['🍣', 'Sushi'], ['🥨', 'Pretzel'], ['🧁', 'Cupcake'],
    ['🍒', 'Cherries'], ['🍇', 'Grapes'], ['🍑', 'Peach'], ['🥭', 'Mango'], ['🥝', 'Kiwi'], ['🍌', 'Banana'], ['🍋', 'Lemon'], ['🥥', 'Coconut'], ['🥦', 'Broccoli'], ['🍄', 'Mushroom'], ['🌽', 'Corn'], ['🥐', 'Croissant'], ['🥞', 'Pancakes'], ['🧇', 'Waffle'], ['🥯', 'Bagel'], ['🥪', 'Sandwich'], ['🍜', 'Noodles'], ['🍝', 'Pasta'], ['🍿', 'Popcorn'], ['🍫', 'Chocolate'], ['🍰', 'Cake'], ['🥧', 'Pie'], ['🧋', 'Bubble tea'], ['🍯', 'Honey'],
    ['🍩', 'Donut'], ['🍪', 'Cookie'], ['🍦', 'Ice cream'], ['☕', 'Coffee'],
  ] },
  { name: 'Activities', avatars: [
    ['⚽️', 'Soccer'], ['🏀', 'Basketball'], ['⚾', 'Baseball'], ['🏈', 'Football'], ['🎾', 'Tennis'], ['🏒', 'Hockey'],
    ['🏊', 'Swimming'], ['🚴', 'Cycling'], ['🛹', 'Skateboard'], ['🎨', 'Art'], ['🎸', 'Guitar'], ['🎹', 'Piano'],
    ['🏐', 'Volleyball'], ['🏸', 'Badminton'], ['🏓', 'Table tennis'], ['🥏', 'Flying disc'], ['🥊', 'Boxing'], ['🥋', 'Martial arts'], ['⛳', 'Golf'], ['🏹', 'Archery'], ['🎣', 'Fishing'], ['🛼', 'Roller skates'], ['⛸️', 'Ice skates'], ['🎿', 'Skiing'], ['🏂', 'Snowboarding'], ['🧗', 'Climbing'], ['🧘', 'Yoga'], ['🏄', 'Surfing'], ['🛶', 'Canoeing'], ['🎻', 'Violin'], ['🥁', 'Drums'], ['🎷', 'Saxophone'], ['🎺', 'Trumpet'], ['🪕', 'Banjo'], ['🧵', 'Sewing'], ['🧶', 'Knitting'], ['📷', 'Photography'], ['🔭', 'Telescope'], ['🔬', 'Microscope'], ['🎬', 'Movies'],
    ['🎮', 'Gaming'], ['🎲', 'Board games'], ['📚', 'Books'], ['🧩', 'Puzzle'], ['🎭', 'Theater'], ['🎤', 'Singing'],
  ] },
  { name: 'Nature & space', avatars: [
    ['🌻', 'Sunflower'], ['🌸', 'Blossom'], ['🌹', 'Rose'], ['🌵', 'Cactus'], ['🌳', 'Tree'], ['🍀', 'Clover'],
    ['🌈', 'Rainbow'], ['☀️', 'Sun'], ['🌙', 'Moon'], ['⭐', 'Star'], ['🪐', 'Planet'], ['🚀', 'Rocket'],
    ['🌺', 'Hibiscus'], ['🌷', 'Tulip'], ['🪻', 'Hyacinth'], ['🪷', 'Lotus'], ['🌼', 'Daisy'], ['🪴', 'Plant'], ['🌴', 'Palm tree'], ['🎋', 'Bamboo'], ['🌲', 'Evergreen'], ['🍁', 'Maple leaf'], ['🍂', 'Autumn'], ['🌾', 'Wheat'], ['🌎', 'Earth'], ['🌠', 'Shooting star'], ['☄️', 'Comet'], ['🌌', 'Milky Way'], ['🛸', 'Flying saucer'], ['🛰️', 'Satellite'], ['🌋', 'Volcano'], ['🏝️', 'Island'], ['🏜️', 'Desert'], ['🌅', 'Sunrise'], ['🌇', 'Sunset'], ['⚡', 'Lightning'],
    ['⛰️', 'Mountain'], ['🌊', 'Wave'], ['🔥', 'Fire'], ['❄️', 'Snowflake'],
  ] },
  { name: 'Favorites', avatars: [
    ['🤖', 'Robot'], ['👾', 'Space invader'], ['💎', 'Gem'], ['👑', 'Crown'], ['🧸', 'Teddy bear'], ['🪁', 'Kite'],
    ['🏰', 'Castle'], ['⛺', 'Tent'], ['🚂', 'Train'], ['🚗', 'Car'], ['✈️', 'Airplane'], ['❤️', 'Heart'],
    ['🚒', 'Fire engine'], ['🚑', 'Ambulance'], ['🚓', 'Police car'], ['🚜', 'Tractor'], ['🏎️', 'Race car'], ['🏍️', 'Motorcycle'], ['🚲', 'Bicycle'], ['🚁', 'Helicopter'], ['⛵', 'Sailboat'], ['🛳️', 'Ship'], ['🎡', 'Ferris wheel'], ['🎠', 'Carousel'], ['🎢', 'Roller coaster'], ['🗺️', 'Map'], ['🧭', 'Compass'], ['🎒', 'Backpack'], ['🪄', 'Magic wand'], ['🛡️', 'Shield'], ['🗝️', 'Key'], ['🎁', 'Gift'], ['🏆', 'Trophy'], ['🏅', 'Medal'], ['🧡', 'Orange heart'], ['💛', 'Yellow heart'], ['🩷', 'Pink heart'], ['🩵', 'Light blue heart'],
    ['💜', 'Purple heart'], ['💙', 'Blue heart'], ['💚', 'Green heart'], ['✨', 'Sparkles'],
  ] },
];

export function EmojiAvatarPicker({ value, onChange }: { value: string; onChange: (avatar: string) => void }) {
  const [group, setGroup] = useState(AVATAR_GROUPS[0].name);
  const [search, setSearch] = useState('');
  const choices = search.trim()
    ? AVATAR_GROUPS.flatMap((entry) => entry.avatars.filter(([emoji, label]) => `${entry.name} ${label}`.toLowerCase().includes(search.trim().toLowerCase()) || emoji === search.trim()))
    : AVATAR_GROUPS.find((entry) => entry.name === group)!.avatars;
  return <div className="emoji-avatar-picker">
    <div className="row gap-10"><span className="emoji-avatar-picker__preview" aria-label="Selected avatar">{value}</span>
      <Field label="Search emoji"><input className="input" type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Animal, guitar, star…" /></Field>
    </div>
    {!search ? <div className="chip-row" role="group" aria-label="Avatar categories">
      {AVATAR_GROUPS.map((entry) => <button type="button" key={entry.name} className={`chip ${group === entry.name ? 'chip--active' : ''}`}
        aria-pressed={group === entry.name} onClick={() => setGroup(entry.name)}>{entry.name}</button>)}
    </div> : null}
    <p className="muted">{AVATAR_GROUPS.reduce((total, entry) => total + entry.avatars.length, 0)} emoji choices · or paste your own below</p>
    <div className="emoji-avatar-picker__choices" role="group" aria-label="Emoji avatars">
      {choices.map(([emoji, label]) => <button type="button" key={emoji} className={`avatar-option ${value === emoji ? 'avatar-option--active' : ''}`}
        title={label} aria-label={label} aria-pressed={value === emoji} onClick={() => onChange(emoji)} data-focusable>{emoji}</button>)}
      {!choices.length ? <p className="muted">No matching emoji. You can paste an emoji below.</p> : null}
    </div>
    <Field label="Custom avatar" hint="Paste an emoji from your device’s emoji keyboard.">
      <input className="input" value={value} maxLength={32} onChange={(event) => onChange(event.target.value)} />
    </Field>
  </div>;
}
