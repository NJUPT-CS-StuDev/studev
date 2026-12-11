// Run on a host with a patched source checkout: c++ -std=c++17 -I native/src
// scripts/smoke/save-refresh/plan-test.cpp -o /tmp/check-plan && /tmp/check-plan
#include "web_published_world.h"
#include <cassert>

int main() {
    using published_world::Plan;
    const std::string sha(64, 'a'), token(32, 'b');
    const std::string url = "https://fixture.invalid/world/assets/" + sha + "/world.pack";
    const std::string good = url + "\npublished-world/1\nnjupt\n" + sha + "\n" + token + "\n-";
    Plan p;
    assert(p.parse(good));
    assert(!p.parse(good + "\nextra"));
    assert(!p.parse("wrong\npublished-world/1\nnjupt\n" + sha + "\n-\n-"));
    assert(!p.parse(url + "\npublished-world/1\nother\n" + sha + "\n-\n-"));
    assert(!p.parse(url + "\npublished-world/1\nnjupt\n" + sha + "\nbad\n-"));
}
