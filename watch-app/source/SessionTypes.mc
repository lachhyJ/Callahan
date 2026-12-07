import Toybox.Lang;

// The session types the watch offers, as [ActivitySessionType id, label].
// The ids are Callahan's seeded rows (backend/Data/AppDbContext.cs HasData)
// and are what the watch app data carries; the backend refuses an id that
// isn't an Ultimate type.
module SessionTypes {
    const ALL = [
        [7, "Club Training"],
        [6, "Pod"],
        [5, "Throws"],
        [8, "Game"],
    ];

    function count() as Number { return ALL.size(); }
    function id(i as Number) as Number { return (ALL[i] as Array)[0] as Number; }
    function label(i as Number) as String { return (ALL[i] as Array)[1] as String; }
}

// The field sessions, as [plan key, ActivitySessionType id, label].
module FieldTypes {
    const ALL = [
        ["field-1", 9, "Field 1"],
        ["field-2", 10, "Field 2"],
    ];

    function count() as Number { return ALL.size(); }
    function key(i as Number) as String { return (ALL[i] as Array)[0] as String; }
    function id(i as Number) as Number { return (ALL[i] as Array)[1] as Number; }
    function label(i as Number) as String { return (ALL[i] as Array)[2] as String; }
}

// Block kinds, as [wire value, label]. The wire values are the backend's
// WatchSessionsController.BlockKinds.
module BlockKinds {
    const ALL = [
        ["drill", "Drill"],
        ["throwing", "Throwing"],
        ["gameplay", "Gameplay"],
        ["misc", "Misc"],
    ];
    const DRILL = 0;
    const MISC = 3;

    function count() as Number { return ALL.size(); }
    function wire(i as Number) as String { return (ALL[i] as Array)[0] as String; }
    function label(i as Number) as String { return (ALL[i] as Array)[1] as String; }
}
