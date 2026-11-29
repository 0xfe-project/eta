# PROBE ONLY (task #514): what a slow client does, 400 ms between the reply ending and the test seeing it.
import sys
p = "apps/eta/test/captain.test.ts"
s = open(p, encoding="utf-8").read()
a = """    await w.settled(group.id, assigned.replyIds[0]!);
    const baseline = w.host.product.captain.store.assignment("""
i = s.index("reviews an assignment with no new messages after it has been silent")
j = s.index(a, i)
s = s[:j] + a.replace("    const baseline", "    await new Promise((r) => setTimeout(r, 400));\n    const baseline") + s[j + len(a):]
open(p, "w", encoding="utf-8").write(s)
