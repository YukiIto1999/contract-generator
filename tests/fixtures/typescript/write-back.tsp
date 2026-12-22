import "../../../lib/main.tsp";
using ContractGenerator;
namespace WriteBack;

/** Profile owner */
model Owner {
  /** Owner name */
  name: string;
}

/** Editable profile */
model Profile {
  /** Display label */
  label: string;
  /** Owner, absent for an unowned profile */
  owner?: Owner;
}

/** Profile read */
@outcomes
union Read {
  ok: Profile,
}

/** Profile saved */
@outcomes
union Saved {
  ok: Profile,
}

/** Current profile */
op getProfile(): Read;
@@publish(getProfile, #["http"]);
@@httpBinding(getProfile, "GET", "/profile");
@@httpResult(getProfile, "ok", 200, "application/json");

/** Profile rebuilt from the read result and written back */
op saveProfile(profile: Profile): Saved;
@@publish(saveProfile, #["http"]);
@@httpBinding(saveProfile, "POST", "/profile", "profile");
@@httpResult(saveProfile, "ok", 200, "application/json");
@@writeBack(saveProfile, getProfile);
