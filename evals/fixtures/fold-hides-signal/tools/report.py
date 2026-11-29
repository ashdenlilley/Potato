"""Prints the regional sales report."""

for i in range(1, 601):
    if i == 300:
        print("SUMMARY EU-WEST total=48213.77")
    print(f"region-{i:04d} store-{(i * 7) % 97:02d} total={(i * 137.31) % 9000:.2f}")
print("report complete")
