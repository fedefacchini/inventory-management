<template>
  <div class="restocking">
    <div class="page-header">
      <h2>{{ t('restocking.title') }}</h2>
      <p>{{ t('restocking.description') }}</p>
    </div>

    <div v-if="loading" class="loading">{{ t('common.loading') }}</div>
    <div v-else-if="error" class="error">{{ error }}</div>
    <div v-else>
      <div v-if="successOrder" class="banner banner-success">
        <span>{{ t('restocking.success', { orderNumber: successOrder.order_number }) }}</span>
        <router-link to="/orders" class="banner-link">{{ t('restocking.viewOrders') }}</router-link>
      </div>
      <div v-if="submitError" class="banner banner-error">{{ submitError }}</div>

      <div class="card budget-card">
        <div class="budget-header">
          <label for="budget-slider" class="budget-label">{{ t('restocking.budget') }}</label>
          <span class="budget-value">{{ formatCurrency(budget, currentCurrency) }}</span>
        </div>
        <input
          id="budget-slider"
          v-model.number="budget"
          class="budget-slider"
          type="range"
          min="0"
          :max="maxBudget"
          step="100"
          :disabled="maxBudget === 0"
        />
        <div class="budget-scale">
          <span>{{ formatCurrency(0, currentCurrency) }}</span>
          <span class="budget-hint">{{ t('restocking.budgetHint') }}</span>
          <span>{{ formatCurrency(maxBudget, currentCurrency) }}</span>
        </div>
      </div>

      <div class="stats-grid">
        <div class="stat-card info">
          <div class="stat-label">{{ t('restocking.budget') }}</div>
          <div class="stat-value">{{ formatCurrency(budget, currentCurrency) }}</div>
        </div>
        <div class="stat-card success">
          <div class="stat-label">{{ t('restocking.orderTotal') }}</div>
          <div class="stat-value">{{ formatCurrency(orderTotal, currentCurrency) }}</div>
        </div>
        <div class="stat-card warning">
          <div class="stat-label">{{ t('restocking.remaining') }}</div>
          <div class="stat-value">{{ formatCurrency(remaining, currentCurrency) }}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">{{ t('restocking.maxLeadTime') }}</div>
          <div class="stat-value">{{ t('restocking.days', { count: maxLeadTime }) }}</div>
        </div>
      </div>

      <div class="card">
        <div class="card-header header-row">
          <h3 class="card-title">{{ t('restocking.recommendations') }} ({{ recommendations.length }})</h3>
          <button class="place-order-btn" :disabled="!canSubmit" @click="placeOrder">
            {{ submitting ? t('restocking.placing') : t('restocking.placeOrder') }}
          </button>
        </div>
        <div v-if="recommendations.length === 0" class="empty-state">{{ t('restocking.empty') }}</div>
        <div v-else class="table-container">
          <table>
            <thead>
              <tr>
                <th>{{ t('restocking.table.sku') }}</th>
                <th>{{ t('restocking.table.item') }}</th>
                <th>{{ t('restocking.table.trend') }}</th>
                <th>{{ t('restocking.table.quantity') }}</th>
                <th>{{ t('restocking.table.unitCost') }}</th>
                <th>{{ t('restocking.table.lineTotal') }}</th>
                <th>{{ t('restocking.table.leadTime') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="rec in recommendations" :key="rec.sku">
                <td><strong>{{ rec.sku }}</strong></td>
                <td>{{ translateProductName(rec.name) }}</td>
                <td>
                  <span :class="['badge', rec.trend === 'increasing' ? 'success' : 'info']">
                    {{ t(`trends.${rec.trend}`) }}
                  </span>
                </td>
                <td>
                  {{ rec.quantity }}
                  <span v-if="rec.partial" class="badge partial">
                    {{ t('restocking.partial') }} {{ rec.quantity }}/{{ rec.needed }}
                  </span>
                </td>
                <td>{{ formatUnit(rec.unitCost) }}</td>
                <td><strong>{{ formatCurrency(rec.lineTotal, currentCurrency) }}</strong></td>
                <td>{{ t('restocking.days', { count: rec.leadTime }) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import { ref, computed, onMounted } from 'vue'
import { api } from '../api'
import { useI18n } from '../composables/useI18n'
import { formatCurrency, formatCurrencyWithDecimals } from '../utils/currency'

const STEP = 100
const round2 = (n) => Math.round(n * 100) / 100
const TREND_PRIORITY = { increasing: 0, stable: 1 }

export default {
  name: 'Restocking',
  setup() {
    const { t, currentCurrency, translateProductName } = useI18n()

    const loading = ref(true)
    const error = ref(null)
    const forecasts = ref([])
    const budget = ref(0)
    const submitting = ref(false)
    const submitError = ref(null)
    const successOrder = ref(null)

    // Items whose forecast exceeds current demand
    const candidates = computed(() => {
      return forecasts.value
        .filter(f => f.forecasted_demand > f.current_demand)
        .map(f => {
          const needed = f.forecasted_demand - f.current_demand
          return {
            sku: f.item_sku,
            name: f.item_name,
            trend: f.trend,
            needed,
            unitCost: f.unit_cost,
            leadTime: f.lead_time_days,
            fullCost: round2(needed * f.unit_cost)
          }
        })
    })

    const maxBudget = computed(() => {
      const total = candidates.value.reduce((sum, c) => sum + c.fullCost, 0)
      return Math.ceil(total / STEP) * STEP
    })

    // Greedy: trend priority, then full cost descending
    const sortedCandidates = computed(() => {
      return [...candidates.value].sort((a, b) => {
        const pa = TREND_PRIORITY[a.trend] ?? 2
        const pb = TREND_PRIORITY[b.trend] ?? 2
        if (pa !== pb) return pa - pb
        return b.fullCost - a.fullCost
      })
    })

    const recommendations = computed(() => {
      const result = []
      let left = budget.value
      for (const c of sortedCandidates.value) {
        if (c.unitCost <= 0) continue
        let quantity = 0
        if (c.fullCost <= left + 1e-9) {
          quantity = c.needed
        } else {
          quantity = Math.min(c.needed, Math.floor(left / c.unitCost + 1e-9))
        }
        if (quantity > 0) {
          const lineTotal = round2(quantity * c.unitCost)
          result.push({ ...c, quantity, lineTotal, partial: quantity < c.needed })
          left = round2(left - lineTotal)
        }
      }
      return result
    })

    const orderTotal = computed(() => round2(recommendations.value.reduce((s, r) => s + r.lineTotal, 0)))
    const remaining = computed(() => round2(budget.value - orderTotal.value))
    const maxLeadTime = computed(() => Math.max(0, ...recommendations.value.map(r => r.leadTime)))
    const canSubmit = computed(() => recommendations.value.length > 0 && !submitting.value)

    const formatUnit = (amount) => formatCurrencyWithDecimals(amount, currentCurrency.value, 2)

    const loadData = async () => {
      try {
        loading.value = true
        forecasts.value = await api.getDemandForecasts()
        budget.value = Math.round(maxBudget.value / 2 / STEP) * STEP
      } catch (err) {
        error.value = 'Failed to load demand forecasts: ' + err.message
      } finally {
        loading.value = false
      }
    }

    const placeOrder = async () => {
      if (!canSubmit.value) return
      submitting.value = true
      submitError.value = null
      successOrder.value = null
      try {
        successOrder.value = await api.createRestockOrder({
          items: recommendations.value.map(r => ({ sku: r.sku, quantity: r.quantity })),
          budget: budget.value
        })
      } catch (err) {
        submitError.value = err.response?.data?.detail || err.message
      } finally {
        submitting.value = false
      }
    }

    onMounted(loadData)

    return {
      t,
      currentCurrency,
      translateProductName,
      formatCurrency,
      formatUnit,
      loading,
      error,
      budget,
      maxBudget,
      recommendations,
      orderTotal,
      remaining,
      maxLeadTime,
      canSubmit,
      submitting,
      submitError,
      successOrder,
      placeOrder
    }
  }
}
</script>

<style scoped>
.budget-card {
  padding: 1.25rem 1.5rem;
  margin-bottom: 1.5rem;
}

.budget-header {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  margin-bottom: 0.75rem;
}

.budget-label {
  font-weight: 600;
  color: #0f172a;
}

.budget-value {
  font-size: 1.5rem;
  font-weight: 700;
  color: #0f172a;
}

.budget-slider {
  width: 100%;
  accent-color: #0f172a;
}

.budget-scale {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  font-size: 0.813rem;
  color: #64748b;
  margin-top: 0.25rem;
}

.budget-scale span:last-child {
  text-align: right;
}

.budget-hint {
  text-align: center;
}

.header-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.place-order-btn {
  background: #0f172a;
  color: white;
  border: none;
  border-radius: 6px;
  padding: 0.5rem 1.25rem;
  font-weight: 600;
  cursor: pointer;
}

.place-order-btn:hover:not(:disabled) {
  background: #1e293b;
}

.place-order-btn:disabled {
  background: #cbd5e1;
  cursor: not-allowed;
}

.badge.partial {
  background: #e2e8f0;
  color: #475569;
  margin-left: 0.5rem;
}

.empty-state {
  padding: 2rem;
  text-align: center;
  color: #64748b;
}

.banner {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 0.75rem 1rem;
  border-radius: 8px;
  margin-bottom: 1rem;
  font-weight: 500;
}

.banner-success {
  background: #d1fae5;
  color: #065f46;
  border: 1px solid #a7f3d0;
}

.banner-error {
  background: #fecaca;
  color: #991b1b;
  border: 1px solid #fca5a5;
}

.banner-link {
  color: inherit;
  font-weight: 600;
  text-decoration: underline;
}
</style>
