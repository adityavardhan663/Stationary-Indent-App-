import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TextInput,
  TouchableOpacity,
  RefreshControl
} from 'react-native';
import client from '../../src/api/client';
import { getSecureToken } from '../../src/auth/storage';
import { onSessionCleared } from '../../src/auth/session';
import Card from '../../src/components/Card';
import ScreenHeader from '../../src/components/ScreenHeader';
import EmptyState from '../../src/components/EmptyState';
import LoadingState from '../../src/components/LoadingState';
import ErrorState from '../../src/components/ErrorState';
import { colors, radii, spacing, typography, layout } from '../../src/theme';

export default function InventoryScreen() {
  const [items, setItems] = useState([]);
  const [search, setSearch] = useState('');
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);

  const fetchInventory = useCallback(async () => {
    const token = await getSecureToken('authToken');
    if (!token) return;

    setError(null);
    try {
      const res = await client.get('/items');
      setItems(res.data?.data || []);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not load store inventory.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchInventory();
    return onSessionCleared(() => {
      setItems([]);
      setSearch('');
      setLowStockOnly(false);
      setError(null);
    });
  }, [fetchInventory]);

  const onRefresh = () => {
    setRefreshing(true);
    fetchInventory();
  };

  const isLowStock = (item) => {
    const reorder = item.reorderLevel ?? 5;
    return Number(item.stock || 0) <= reorder;
  };

  const lowStockCount = items.filter(isLowStock).length;

  const filteredItems = items.filter((item) => {
    if (lowStockOnly && !isLowStock(item)) return false;
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return (
      item.name?.toLowerCase().includes(q) ||
      item.code?.toLowerCase().includes(q) ||
      item.category?.toLowerCase().includes(q)
    );
  });

  if (loading && !refreshing) {
    return (
      <View style={styles.container}>
        <LoadingState skeleton count={4} />
      </View>
    );
  }

  if (error && items.length === 0) {
    return (
      <View style={styles.container}>
        <ErrorState
          title="Could Not Load Inventory"
          message={error}
          onRetry={fetchInventory}
        />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <ScreenHeader
        title="Store Inventory"
        subtitle="Read-only central stationery stock levels"
        rightElement={
          <View style={styles.totalBadge}>
            <Text style={styles.totalBadgeText}>{items.length} ITEMS</Text>
          </View>
        }
      />

      {/* Search & Filter Row */}
      <View style={styles.filterSection}>
        <TextInput
          style={styles.searchInput}
          placeholder="Search by name, code, or category..."
          placeholderTextColor={colors.textDim}
          value={search}
          onChangeText={setSearch}
          autoCorrect={false}
        />

        <View style={styles.chipsRow}>
          <TouchableOpacity
            style={[styles.filterChip, !lowStockOnly && styles.filterChipActive]}
            onPress={() => setLowStockOnly(false)}
            activeOpacity={0.7}>
            <Text style={[styles.filterChipText, !lowStockOnly && styles.filterChipTextActive]}>
              All Items ({items.length})
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.filterChip,
              lowStockOnly && styles.filterChipLowActive
            ]}
            onPress={() => setLowStockOnly(!lowStockOnly)}
            activeOpacity={0.7}>
            <Text
              style={[
                styles.filterChipText,
                lowStockOnly && styles.filterChipLowTextActive
              ]}>
              ⚠️ Low stock ({lowStockCount})
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      <FlatList
        data={filteredItems}
        keyExtractor={(item) => item._id}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.primaryLight}
          />
        }
        contentContainerStyle={styles.listContainer}
        ListEmptyComponent={
          <EmptyState
            icon="📦"
            title={lowStockOnly ? 'No Low-Stock Items' : 'No Matching Items'}
            description={
              lowStockOnly
                ? 'All inventory items are currently above their reorder levels.'
                : 'Try adjusting your search query.'
            }
          />
        }
        renderItem={({ item }) => {
          const low = isLowStock(item);
          const out = Number(item.stock || 0) <= 0;

          return (
            <Card
              style={styles.itemCard}
              activeBorder={out ? colors.dangerBorder : low ? colors.warningBorder : null}>
              <View style={styles.itemTopRow}>
                <View style={{ flex: 1, paddingRight: spacing.sm }}>
                  <Text style={styles.itemName}>{item.name}</Text>
                  <Text style={styles.itemCode}>
                    {item.code || 'NO CODE'}
                    {item.category ? ` • ${item.category}` : ''}
                  </Text>
                </View>

                {out ? (
                  <View style={[styles.stockBadge, styles.stockBadgeOut]}>
                    <Text style={styles.stockBadgeTextOut}>OUT OF STOCK</Text>
                  </View>
                ) : low ? (
                  <View style={[styles.stockBadge, styles.stockBadgeLow]}>
                    <Text style={styles.stockBadgeTextLow}>LOW STOCK</Text>
                  </View>
                ) : (
                  <View style={[styles.stockBadge, styles.stockBadgeOk]}>
                    <Text style={styles.stockBadgeTextOk}>IN STOCK</Text>
                  </View>
                )}
              </View>

              <View style={styles.metricsRow}>
                <View style={styles.metricBox}>
                  <Text style={styles.metricLabel}>Current Stock</Text>
                  <Text
                    style={[
                      styles.metricValue,
                      out
                        ? styles.metricDanger
                        : low
                          ? styles.metricWarning
                          : styles.metricSuccess
                    ]}>
                    {item.stock ?? 0} {item.unit}
                  </Text>
                </View>

                <View style={styles.metricBox}>
                  <Text style={styles.metricLabel}>Reorder Level</Text>
                  <Text style={styles.metricValueNeutral}>
                    {item.reorderLevel ?? 5} {item.unit}
                  </Text>
                </View>
              </View>
            </Card>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
    padding: spacing.md
  },
  totalBadge: {
    backgroundColor: colors.primarySubtle,
    borderWidth: 1,
    borderColor: colors.borderFocus,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xxs + 1,
    borderRadius: radii.xs
  },
  totalBadgeText: {
    color: colors.primaryLight,
    fontSize: typography.xs,
    fontWeight: '800'
  },
  filterSection: {
    marginBottom: spacing.md
  },
  searchInput: {
    backgroundColor: colors.backgroundElevated,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    color: colors.text,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: typography.sm,
    minHeight: layout.minTouchTarget,
    marginBottom: spacing.sm
  },
  chipsRow: {
    flexDirection: 'row',
    gap: spacing.sm
  },
  filterChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
    borderRadius: radii.full,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    minHeight: 34,
    justifyContent: 'center'
  },
  filterChipActive: {
    backgroundColor: colors.primarySubtle,
    borderColor: colors.borderFocus
  },
  filterChipLowActive: {
    backgroundColor: colors.warningSubtle,
    borderColor: colors.warningBorder
  },
  filterChipText: {
    color: colors.textMuted,
    fontSize: typography.xs,
    fontWeight: '700'
  },
  filterChipTextActive: {
    color: colors.primaryLight
  },
  filterChipLowTextActive: {
    color: colors.warningLight
  },
  listContainer: {
    paddingBottom: spacing.xxxl
  },
  itemCard: {
    padding: spacing.lg,
    marginBottom: spacing.sm
  },
  itemTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: spacing.md
  },
  itemName: {
    color: colors.text,
    fontSize: typography.md,
    fontWeight: '700'
  },
  itemCode: {
    color: colors.textMuted,
    fontSize: typography.xs,
    marginTop: 2
  },
  stockBadge: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radii.xs,
    borderWidth: 1
  },
  stockBadgeOk: {
    backgroundColor: colors.successSubtle,
    borderColor: colors.successBorder
  },
  stockBadgeLow: {
    backgroundColor: colors.warningSubtle,
    borderColor: colors.warningBorder
  },
  stockBadgeOut: {
    backgroundColor: colors.dangerSubtle,
    borderColor: colors.dangerBorder
  },
  stockBadgeTextOk: {
    color: colors.successLight,
    fontSize: 10,
    fontWeight: '800'
  },
  stockBadgeTextLow: {
    color: colors.warningLight,
    fontSize: 10,
    fontWeight: '800'
  },
  stockBadgeTextOut: {
    color: colors.dangerLight,
    fontSize: 10,
    fontWeight: '800'
  },
  metricsRow: {
    flexDirection: 'row',
    gap: spacing.md
  },
  metricBox: {
    flex: 1,
    backgroundColor: colors.backgroundElevated,
    borderRadius: radii.sm,
    padding: spacing.sm,
    borderWidth: 1,
    borderColor: colors.borderSubtle
  },
  metricLabel: {
    color: colors.textDim,
    fontSize: typography.xs - 1,
    fontWeight: '600',
    marginBottom: 2
  },
  metricValue: {
    fontSize: typography.sm,
    fontWeight: '800'
  },
  metricValueNeutral: {
    color: colors.textSecondary,
    fontSize: typography.sm,
    fontWeight: '700'
  },
  metricSuccess: {
    color: colors.successLight
  },
  metricWarning: {
    color: colors.warningLight
  },
  metricDanger: {
    color: colors.dangerLight
  }
});
