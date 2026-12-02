import sys

text = open(sys.argv[1]).read()
counts = {}
for word in text.lower().split():
    counts[word] = counts.get(word, 0) + 1
for word, n in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))[:3]:
    print(word, n)
