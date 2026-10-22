"use client";

import { Search, X } from "lucide-react";
import { useState } from "react";
import {
  AdminTable as Table,
  AdminTableRow as TableRow,
} from "@/components/admin/AdminTable";
import {
  AdminTableHead,
  AdminTableHeader,
} from "@/components/admin/AdminTableHeader";
import { LoginLinkButton } from "@/components/admin/LoginLinkButton";
import { RoleActionButton } from "@/components/admin/RoleActionButton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { TableBody, TableCell } from "@/components/ui/table";
import type { AppRole } from "@/config/admin";
import { useTableSort } from "@/hooks/use-table-sort";
import { displayNameFor } from "@/lib/admin/display-name";

/** Only the fields needed for display and the server-computed access safeguard. */
export interface UserRow {
  id: string;
  display_name: string | null;
  email: string | null;
  role: AppRole;
  created_at: string | null;
  disabledReason: string | null;
}

const ROLE_OPTIONS = [
  { value: "all", label: "All roles" },
  { value: "admin", label: "Admin" },
  { value: "user", label: "User" },
];

const dtFmt = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: "Europe/London",
});

/** Search and role filtering share the loaded list; access safeguards stay server-derived. */
export function UsersTable({ users }: { users: UserRow[] }) {
  const [search, setSearch] = useState("");
  const [role, setRole] = useState("all");
  const query = search.trim().toLowerCase();
  const filteredUsers = users.filter(
    (user) =>
      (role === "all" || user.role === role) &&
      (!query ||
        [displayNameFor(user), user.email ?? ""].some((value) =>
          value.toLowerCase().includes(query),
        )),
  );
  const sorting = useTableSort(
    filteredUsers,
    {
      name: displayNameFor,
      email: (user) => user.email,
      role: (user) => user.role,
      joined: (user) => (user.created_at ? Date.parse(user.created_at) : null),
    },
    { column: "joined", direction: "desc" },
  );
  const hasFilters = search.length > 0 || role !== "all";

  return (
    <section aria-label="Users" className="space-y-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex w-full flex-col gap-2 sm:max-w-sm">
          <Label htmlFor="users-search">Search users</Label>
          <InputGroup>
            <InputGroupAddon>
              <Search aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput
              id="users-search"
              type="search"
              placeholder="Search name or email…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </InputGroup>
        </div>
        <div className="flex flex-col gap-2 sm:w-40">
          <Label htmlFor="users-role">Role</Label>
          <Select
            items={ROLE_OPTIONS}
            value={role}
            onValueChange={(value) => setRole(value ?? "all")}
          >
            <SelectTrigger id="users-role" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ROLE_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {hasFilters ? (
          <Button
            variant="ghost"
            onClick={() => {
              setSearch("");
              setRole("all");
            }}
          >
            <X aria-hidden="true" />
            Clear filters
          </Button>
        ) : null}
      </div>
      <p role="status" className="text-sm text-muted-foreground">
        {filteredUsers.length} of {users.length} users
      </p>
      <div className="overflow-x-auto rounded-lg border border-border">
        <Table columns={["name", "email", "role", "joined", "access"]}>
          <AdminTableHeader>
            <TableRow>
              {/* Name and Email both: this is the page where invites and role
                  changes are made by email address, so the account must stay
                  identifiable even once everyone has a display name. */}
              <AdminTableHead {...sorting.headerProps("name")}>
                Name
              </AdminTableHead>
              <AdminTableHead {...sorting.headerProps("email")}>
                Email
              </AdminTableHead>
              <AdminTableHead {...sorting.headerProps("role")}>
                Role
              </AdminTableHead>
              <AdminTableHead {...sorting.headerProps("joined")}>
                Joined
              </AdminTableHead>
              <AdminTableHead className="text-right">Access</AdminTableHead>
            </TableRow>
          </AdminTableHeader>
          <TableBody>
            {filteredUsers.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={5}
                  className="text-center text-muted-foreground"
                >
                  {users.length === 0
                    ? "No users yet."
                    : "No users match your filters."}
                </TableCell>
              </TableRow>
            ) : (
              sorting.rows.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="font-medium">
                    {displayNameFor(p)}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {p.email ?? "–"}
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={p.role === "admin" ? "default" : "secondary"}
                    >
                      {p.role}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    {p.created_at ? dtFmt.format(new Date(p.created_at)) : "–"}
                  </TableCell>
                  <TableCell className="text-right">
                    {/* Two controls in one cell: they wrap rather than widen, because the
                        login-link control expands into a URL field once minted. */}
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <LoginLinkButton profileId={p.id} />
                      <RoleActionButton
                        profileId={p.id}
                        currentRole={p.role as AppRole}
                        disabledReason={p.disabledReason}
                      />
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}
