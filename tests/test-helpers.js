const HuntState = require("../js/state.js");

function seedTestGame() {
  HuntState.clearPlayerSession();
  const initial = HuntState.saveState(HuntState.createDefaultState(), {
    broadcast: false,
    syncRemote: false
  });

  const { team: team1 } = HuntState.createTeam({ name: "TRAILBLAZERS", players: ["Amina", "Brian"] });
  const { team: team2 } = HuntState.createTeam({ name: "PATHFINDERS", players: ["Chloe", "David"] });
  const { team: team3 } = HuntState.createTeam({ name: "NOMADS", players: ["Elena", "Farid"] });

  const q0 = HuntState.createQuestion({
    question: "What Roman numeral marks the XII / noon position?",
    hint: "Look at the top of the sundial face.",
    answer: "XII",
    points: 100
  });
  const q1 = HuntState.createQuestion({
    question: "What material is the archway plaque made of?",
    hint: "Yellowish-gold metal alloy.",
    answer: "brass",
    points: 100
  });
  const q4 = HuntState.createQuestion({
    question: "What color is the clock's minute hand?",
    hint: "Compare against the white face.",
    answer: "cobalt",
    points: 150
  });

  HuntState.assignQuestionToStation(initial.stations[0].id, q0.id);
  HuntState.assignQuestionToStation(initial.stations[1].id, q1.id);
  HuntState.assignQuestionToStation(initial.stations[4].id, q4.id);

  return HuntState.loadState();
}

module.exports = { seedTestGame };
